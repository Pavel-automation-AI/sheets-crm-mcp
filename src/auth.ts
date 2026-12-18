// Вход в CRM через Google.
//
// Как это работает, когда claude.ai подключается к серверу:
//  1. claude.ai открывает /authorize → мы показываем страницу «Разрешить доступ?».
//  2. Человек нажимает «Разрешить» → отправляем его на вход в Google.
//  3. Google возвращает его на /callback → проверяем, что почта есть в списке ALLOWED_EMAILS.
//  4. Если да — выдаём claude.ai пропуск. Если нет — отказ.

import {
	AuthorizationError,
	CimdFetchError,
	authorizationErrorRedirect,
	type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import {
	checkGoogleClaims,
	decodeJwtPayload,
	escapeHtml,
	isEmailAllowed,
	parseAllowedEmails,
	pkceChallenge,
} from "./access";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Что сервер помнит о вошедшем человеке (хранится зашифрованным). */
export interface AuthProps extends Record<string, unknown> {
	email: string;
}

interface UpstreamData {
	verifier: string;
}

function callbackUrl(env: Env): string {
	return `${publicUrl(env)}/callback`;
}

export function publicUrl(env: Env): string {
	if (!env.PUBLIC_URL) throw new Error("Не задана настройка PUBLIC_URL");
	return env.PUBLIC_URL.replace(/\/+$/, "");
}

function checkAuthConfig(env: Env): void {
	if (!env.GOOGLE_OAUTH_CLIENT_ID) throw new Error("Не задан секрет GOOGLE_OAUTH_CLIENT_ID");
	if (!env.GOOGLE_OAUTH_CLIENT_SECRET) throw new Error("Не задан секрет GOOGLE_OAUTH_CLIENT_SECRET");
	if (parseAllowedEmails(env.ALLOWED_EMAILS).length === 0) {
		throw new Error("Не задан список ALLOWED_EMAILS: некого пускать в CRM");
	}
}

// ---------- Страницы ----------

function page(title: string, body: string, status = 200, headers = new Headers()): Response {
	headers.set("Content-Type", "text/html; charset=utf-8");
	headers.set("Cache-Control", "no-store");
	const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
 body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5;color:#222}
 .box{border:1px solid #ddd;border-radius:12px;padding:1.5rem}
 .warn{background:#fff4d6;border-radius:8px;padding:.75rem}
 button{font-size:1rem;padding:.6rem 1.2rem;border-radius:8px;border:1px solid #888;cursor:pointer;margin-right:.5rem}
 button.main{background:#1a73e8;color:#fff;border-color:#1a73e8}
</style></head>
<body><div class="box">${body}</div></body></html>`;
	return new Response(html, { status, headers });
}

function messagePage(title: string, text: string, status: number): Response {
	return page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>`, status);
}

function consentPage(d: ConsentDescription, handle: string, headers: Headers): Response {
	const who = d.clientDomain
		? `Приложение с сайта <strong>${escapeHtml(d.clientDomain)}</strong>.`
		: "Приложение зарегистрировалось само, его название не проверено.";
	const loopback = d.redirectIsLoopback
		? `<p class="warn">Доступ будет отправлен программе <strong>на этом компьютере</strong>. Продолжайте, только если вы сами только что начали подключение.</p>`
		: "";
	return page(
		"Доступ к CRM",
		`<h1>Разрешить «${escapeHtml(d.clientName)}» доступ к CRM?</h1>
<p>${who} Доступ будет передан на <strong>${escapeHtml(d.redirectHost)}</strong>.</p>
${loopback}
<p>Приложение сможет искать и добавлять контакты в таблице. Дальше нужно будет войти через Google.</p>
<form method="post">
 <input type="hidden" name="handle" value="${escapeHtml(handle)}">
 <button class="main" name="decision" value="approve">Разрешить и войти через Google</button>
 <button name="decision" value="deny">Отказать</button>
</form>`,
		200,
		headers,
	);
}

// ---------- Шаги входа ----------

async function showConsent(request: Request, env: Env): Promise<Response> {
	const oauth = env.OAUTH_PROVIDER;
	const authRequest = await oauth.parseAuthRequest(request);
	const details = await oauth.describeConsent(authRequest);
	const consent = await oauth.beginConsent(authRequest);
	return consentPage(details, consent.handle, consent.headers);
}

async function handleConsentAnswer(request: Request, env: Env): Promise<Response> {
	const oauth = env.OAUTH_PROVIDER;
	const form = await request.formData();
	const handle = String(form.get("handle") ?? "");

	if (form.get("decision") !== "approve") {
		const denied = await oauth.denyConsent(request, handle);
		return new Response(null, { status: 302, headers: denied.headers });
	}

	const approved = await oauth.approveConsent(request, handle);
	const verifier = crypto.randomUUID() + crypto.randomUUID();
	const { state, headers } = await oauth.beginUpstream(approved.request, {
		data: { verifier } satisfies UpstreamData,
		headers: approved.headers,
	});

	const google = new URL(GOOGLE_AUTH_URL);
	google.search = new URLSearchParams({
		client_id: env.GOOGLE_OAUTH_CLIENT_ID,
		redirect_uri: callbackUrl(env),
		response_type: "code",
		scope: "openid email",
		state,
		code_challenge: await pkceChallenge(verifier),
		code_challenge_method: "S256",
		prompt: "select_account",
	}).toString();

	headers.set("Location", google.toString());
	return new Response(null, { status: 302, headers });
}

async function handleGoogleCallback(request: Request, env: Env): Promise<Response> {
	const oauth = env.OAUTH_PROVIDER;
	const { request: original, data, headers } = await oauth.finishUpstream<UpstreamData>(request);
	const params = new URL(request.url).searchParams;

	const deny = (description: string) => {
		headers.set("Location", authorizationErrorRedirect(original, "access_denied", description));
		return new Response(null, { status: 302, headers });
	};

	if (params.get("error") || !params.get("code")) return deny("Вход через Google отменён");

	// Меняем код от Google на данные о человеке.
	const res = await fetch(GOOGLE_TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code: params.get("code")!,
			client_id: env.GOOGLE_OAUTH_CLIENT_ID,
			client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
			redirect_uri: callbackUrl(env),
			code_verifier: data.verifier,
		}),
	});
	if (!res.ok) {
		console.error("Google token exchange failed:", res.status, (await res.text()).slice(0, 300));
		return messagePage("Не получилось войти", "Google не подтвердил вход. Попробуйте подключиться заново.", 502);
	}
	const { id_token } = (await res.json()) as { id_token?: string };
	if (!id_token) return messagePage("Не получилось войти", "Google не прислал данные о пользователе.", 502);

	const who = checkGoogleClaims(decodeJwtPayload(id_token), env.GOOGLE_OAUTH_CLIENT_ID, Math.floor(Date.now() / 1000));
	if (!who.ok) {
		console.warn("Google sign-in rejected:", who.reason);
		return deny(`Вход отклонён: ${who.reason}`);
	}
	if (!isEmailAllowed(who.email, parseAllowedEmails(env.ALLOWED_EMAILS))) {
		console.warn("Sign-in from an email not on the list:", who.email);
		return deny(`У адреса ${who.email} нет доступа к этой CRM`);
	}

	const { redirectTo } = await oauth.completeAuthorization({
		request: original,
		userId: who.userId,
		metadata: { email: who.email },
		scope: original.scope,
		props: { email: who.email } satisfies AuthProps,
	});
	headers.set("Location", redirectTo);
	return new Response(null, { status: 302, headers });
}

// ---------- Маршруты ----------

export const authHandler: ExportedHandler<Env> = {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		try {
			if (pathname === "/authorize" || pathname === "/callback") checkAuthConfig(env);
			if (pathname === "/authorize" && request.method === "GET") return await showConsent(request, env);
			if (pathname === "/authorize" && request.method === "POST") return await handleConsentAnswer(request, env);
			if (pathname === "/callback" && request.method === "GET") return await handleGoogleCallback(request, env);
			if (pathname === "/") {
				return new Response("Sheets CRM MCP: сервер работает. Подключение: /mcp", {
					headers: { "content-type": "text/plain; charset=utf-8" },
				});
			}
			return new Response("Не найдено", { status: 404 });
		} catch (error) {
			if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
			if (error instanceof AuthorizationError) {
				return messagePage("Не получилось", `${error.description} Попробуйте подключиться заново.`, 400);
			}
			if (error instanceof CimdFetchError) {
				return messagePage("Не получилось", "Не удалось проверить приложение, которое просит доступ.", 400);
			}
			console.error("auth error:", error);
			return messagePage("Ошибка сервера", error instanceof Error ? error.message : "Неизвестная ошибка", 500);
		}
	},
};

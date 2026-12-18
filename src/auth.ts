// Signing in to the CRM with Google.
//
// What happens when claude.ai connects to the server:
//  1. claude.ai opens /authorize → we show an "Allow access?" page.
//  2. The person clicks "Allow" → we send them to Google sign-in.
//  3. Google sends them back to /callback → we check that the address is in ALLOWED_EMAILS.
//  4. If it is, claude.ai gets a pass. If not, access is denied.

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

/** What the server remembers about the signed-in person (stored encrypted). */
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
	if (!env.PUBLIC_URL) throw new Error("PUBLIC_URL is not set");
	return env.PUBLIC_URL.replace(/\/+$/, "");
}

function checkAuthConfig(env: Env): void {
	if (!env.GOOGLE_OAUTH_CLIENT_ID) throw new Error("The GOOGLE_OAUTH_CLIENT_ID secret is not set");
	if (!env.GOOGLE_OAUTH_CLIENT_SECRET) throw new Error("The GOOGLE_OAUTH_CLIENT_SECRET secret is not set");
	if (parseAllowedEmails(env.ALLOWED_EMAILS).length === 0) {
		throw new Error("ALLOWED_EMAILS is not set: nobody can be let into the CRM");
	}
}

// ---------- Pages ----------

function page(title: string, body: string, status = 200, headers = new Headers()): Response {
	headers.set("Content-Type", "text/html; charset=utf-8");
	headers.set("Cache-Control", "no-store");
	const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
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
		? `An app from <strong>${escapeHtml(d.clientDomain)}</strong>.`
		: "This app registered itself; its name is not verified.";
	const loopback = d.redirectIsLoopback
		? `<p class="warn">Access will be sent to a program <strong>on this computer</strong>. Continue only if you have just started connecting it yourself.</p>`
		: "";
	return page(
		"CRM access",
		`<h1>Allow "${escapeHtml(d.clientName)}" to access the CRM?</h1>
<p>${who} Access will be sent to <strong>${escapeHtml(d.redirectHost)}</strong>.</p>
${loopback}
<p>The app will be able to search and add contacts in the sheet. Next, you will sign in with Google.</p>
<form method="post">
 <input type="hidden" name="handle" value="${escapeHtml(handle)}">
 <button class="main" name="decision" value="approve">Allow and sign in with Google</button>
 <button name="decision" value="deny">Deny</button>
</form>`,
		200,
		headers,
	);
}

// ---------- Sign-in steps ----------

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

	if (params.get("error") || !params.get("code")) return deny("Google sign-in was cancelled");

	// Exchange Google's code for the person's details.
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
		return messagePage("Sign-in failed", "Google did not confirm the sign-in. Please try connecting again.", 502);
	}
	const { id_token } = (await res.json()) as { id_token?: string };
	if (!id_token) return messagePage("Sign-in failed", "Google did not send the user's details.", 502);

	const who = checkGoogleClaims(decodeJwtPayload(id_token), env.GOOGLE_OAUTH_CLIENT_ID, Math.floor(Date.now() / 1000));
	if (!who.ok) {
		console.warn("Google sign-in rejected:", who.reason);
		return deny(`Sign-in rejected: ${who.reason}`);
	}
	if (!isEmailAllowed(who.email, parseAllowedEmails(env.ALLOWED_EMAILS))) {
		console.warn("Sign-in from an email not on the list:", who.email);
		return deny(`${who.email} does not have access to this CRM`);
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

// ---------- Routes ----------

export const authHandler: ExportedHandler<Env> = {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		try {
			if (pathname === "/authorize" || pathname === "/callback") checkAuthConfig(env);
			if (pathname === "/authorize" && request.method === "GET") return await showConsent(request, env);
			if (pathname === "/authorize" && request.method === "POST") return await handleConsentAnswer(request, env);
			if (pathname === "/callback" && request.method === "GET") return await handleGoogleCallback(request, env);
			if (pathname === "/") {
				return new Response("Sheets CRM MCP: the server is running. Connect at /mcp", {
					headers: { "content-type": "text/plain; charset=utf-8" },
				});
			}
			return new Response("Not found", { status: 404 });
		} catch (error) {
			if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
			if (error instanceof AuthorizationError) {
				return messagePage("Something went wrong", `${error.description} Please try connecting again.`, 400);
			}
			if (error instanceof CimdFetchError) {
				return messagePage("Something went wrong", "Could not verify the app that is asking for access.", 400);
			}
			console.error("auth error:", error);
			return messagePage("Server error", error instanceof Error ? error.message : "Unknown error", 500);
		}
	},
};

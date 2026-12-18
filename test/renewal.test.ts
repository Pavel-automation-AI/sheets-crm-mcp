// Автотест продления входа на настоящей библиотеке OAuth с нашими настройками.
// Проверяет: пока почта в ALLOWED_EMAILS — вход продлевается; убрали почту —
// следующее продление не проходит, и вход отозван насовсем.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { ACCESS_TOKEN_TTL, REFRESH_TOKEN_IDLE_TTL, canRenew, providerOptions } from "../src/oauth-config.ts";

const BASE = "https://crm.example.com";
const REDIRECT = "https://client.example.com/cb";
const EMAIL = "pavel@example.com";

/** Хранилище KV в памяти вместо настоящего Cloudflare KV. */
function memoryKV() {
	const data = new Map<string, string>();
	return {
		async get(key: string, type?: string | { type?: string }) {
			const value = data.get(key);
			if (value === undefined) return null;
			const t = typeof type === "string" ? type : type?.type;
			return t === "json" ? JSON.parse(value) : value;
		},
		async put(key: string, value: string) {
			data.set(key, value);
		},
		async delete(key: string) {
			data.delete(key);
		},
		async list({ prefix = "" }: { prefix?: string } = {}) {
			const keys = [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name }));
			return { keys, list_complete: true, cursor: "" };
		},
	};
}

/** Собирает сервер с нашими настройками. Вход через Google заменён: сразу «входит» EMAIL. */
function makeServer() {
	const env: Record<string, unknown> = { ALLOWED_EMAILS: EMAIL, OAUTH_KV: memoryKV() };
	const provider = new OAuthProvider(
		providerOptions(BASE, {
			apiHandler: {
				fetch: (_req: Request, _env: unknown, ctx: { props: { email: string } }) =>
					new Response(`ok ${ctx.props.email}`),
			} as never,
			defaultHandler: {
				async fetch(request: Request, env: Env) {
					const oauth = env.OAUTH_PROVIDER;
					const authRequest = await oauth.parseAuthRequest(request);
					const { redirectTo } = await oauth.completeAuthorization({
						request: authRequest,
						userId: "google-user-1",
						metadata: {},
						scope: authRequest.scope,
						props: { email: EMAIL },
					});
					return Response.redirect(redirectTo, 302);
				},
			} as never,
		}),
	);
	const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as never;
	const call = (url: string, init?: RequestInit) => provider.fetch(new Request(`${BASE}${url}`, init), env as never, ctx);
	return { env, call };
}

async function signIn(call: ReturnType<typeof makeServer>["call"]) {
	const reg = await call("/register", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", client_name: "test" }),
	});
	assert.equal(reg.status, 201, await reg.clone().text());
	const { client_id } = (await reg.json()) as { client_id: string };

	const verifier = randomBytes(32).toString("base64url");
	const authorize = await call(
		"/authorize?" +
			new URLSearchParams({
				response_type: "code",
				client_id,
				redirect_uri: REDIRECT,
				code_challenge: createHash("sha256").update(verifier).digest("base64url"),
				code_challenge_method: "S256",
				state: "s1",
			}),
	);
	const code = new URL(authorize.headers.get("location")!).searchParams.get("code")!;
	assert.ok(code, "сервер должен выдать код входа");

	const tokens = await tokenRequest(call, {
		grant_type: "authorization_code",
		code,
		redirect_uri: REDIRECT,
		client_id,
		code_verifier: verifier,
	});
	assert.equal(tokens.status, 200);
	return { client_id, ...(tokens.body as { access_token: string; refresh_token: string; expires_in: number }) };
}

async function tokenRequest(call: ReturnType<typeof makeServer>["call"], params: Record<string, string>) {
	const res = await call("/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(params),
	});
	return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const useMcp = (call: ReturnType<typeof makeServer>["call"], token: string) =>
	call("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });

// ---------- Правило продления ----------

test("продлевать можно только почту из списка", () => {
	assert.equal(canRenew({ email: "Pavel@Example.com" }, "pavel@example.com, anna@x.com"), true);
	assert.equal(canRenew({ email: "pavel@example.com" }, "anna@x.com"), false);
	assert.equal(canRenew({ email: "pavel@example.com" }, ""), false);
	assert.equal(canRenew({}, "pavel@example.com"), false);
	assert.equal(canRenew(undefined, "pavel@example.com"), false);
});

test("сроки: пропуск на запросы 1 час, вход живёт 30 дней с последнего продления", () => {
	assert.equal(ACCESS_TOKEN_TTL, 3600);
	assert.equal(REFRESH_TOKEN_IDLE_TTL, 30 * 24 * 3600);
});

// ---------- Вся цепочка на настоящей библиотеке ----------

test("пока почта в списке, вход продлевается снова и снова", async () => {
	const { call } = makeServer();
	const first = await signIn(call);
	assert.equal(first.expires_in, 3600);
	assert.equal((await useMcp(call, first.access_token)).status, 200);

	let refresh = first.refresh_token;
	for (let i = 0; i < 3; i++) {
		const renewed = await tokenRequest(call, { grant_type: "refresh_token", refresh_token: refresh, client_id: first.client_id });
		assert.equal(renewed.status, 200, `продление №${i + 1}`);
		refresh = renewed.body.refresh_token as string;
		assert.equal((await useMcp(call, renewed.body.access_token as string)).status, 200);
	}
});

test("почту убрали из списка — следующее продление не проходит, и вход отозван насовсем", async () => {
	const { env, call } = makeServer();
	const first = await signIn(call);

	env.ALLOWED_EMAILS = "someone-else@example.com";

	const renewed = await tokenRequest(call, { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: first.client_id });
	assert.equal(renewed.status, 400);
	assert.equal(renewed.body.error, "invalid_grant");

	// Вход отозван целиком: даже если почту вернуть, старый ключ продления уже не работает.
	env.ALLOWED_EMAILS = EMAIL;
	const again = await tokenRequest(call, { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: first.client_id });
	assert.equal(again.status, 400);
	assert.equal((await useMcp(call, first.access_token)).status, 401, "и действующий часовой пропуск тоже отозван");
});

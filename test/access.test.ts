// Автотесты входа: кого пускаем в CRM. Запуск: npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import {
	checkGoogleClaims,
	decodeJwtPayload,
	escapeHtml,
	isEmailAllowed,
	parseAllowedEmails,
	pkceChallenge,
} from "../src/access.ts";

const CLIENT_ID = "123.apps.googleusercontent.com";
const NOW = 1_800_000_000;
const GOOD = {
	iss: "https://accounts.google.com",
	aud: CLIENT_ID,
	exp: NOW + 600,
	sub: "1098765",
	email: "Pavel@Example.com",
	email_verified: true,
};

// ---------- Список разрешённых адресов ----------

test("список адресов: запятые, пробелы, регистр", () => {
	assert.deepEqual(parseAllowedEmails(" A@x.com, b@y.com;c@z.com\n"), ["a@x.com", "b@y.com", "c@z.com"]);
});

test("пустой список — никого не пускаем", () => {
	assert.deepEqual(parseAllowedEmails(undefined), []);
	assert.equal(isEmailAllowed("a@x.com", parseAllowedEmails("")), false);
});

test("адрес из списка пускаем, без учёта регистра", () => {
	assert.equal(isEmailAllowed("PAVEL@example.com", ["pavel@example.com"]), true);
});

test("чужой адрес не пускаем", () => {
	assert.equal(isEmailAllowed("stranger@example.com", ["pavel@example.com"]), false);
});

test("похожий адрес не считается тем же", () => {
	const allowed = ["pavel@example.com"];
	assert.equal(isEmailAllowed("pavel@example.com.evil.com", allowed), false);
	assert.equal(isEmailAllowed("xpavel@example.com", allowed), false);
});

test("без адреса не пускаем", () => {
	assert.equal(isEmailAllowed(undefined, ["pavel@example.com"]), false);
	assert.equal(isEmailAllowed("", ["pavel@example.com"]), false);
});

// ---------- Данные от Google ----------

test("правильный токен Google принимается, почта приводится к маленьким буквам", () => {
	assert.deepEqual(checkGoogleClaims(GOOD, CLIENT_ID, NOW), { ok: true, email: "pavel@example.com", userId: "1098765" });
});

test("старый вариант iss тоже принимается", () => {
	assert.ok(checkGoogleClaims({ ...GOOD, iss: "accounts.google.com" }, CLIENT_ID, NOW).ok);
});

const BAD: [string, Record<string, unknown>][] = [
	["выдан не Google", { ...GOOD, iss: "https://evil.example" }],
	["выдан другому приложению", { ...GOOD, aud: "other.apps.googleusercontent.com" }],
	["просрочен", { ...GOOD, exp: NOW - 1 }],
	["без срока", { ...GOOD, exp: undefined }],
	["без ID пользователя", { ...GOOD, sub: "" }],
	["без почты", { ...GOOD, email: undefined }],
	["почта не подтверждена", { ...GOOD, email_verified: false }],
	["почта подтверждена строкой, а не true", { ...GOOD, email_verified: "true" }],
];

for (const [why, claims] of BAD) {
	test(`токен отклоняется: ${why}`, () => {
		assert.equal(checkGoogleClaims(claims, CLIENT_ID, NOW).ok, false);
	});
}

test("достаёт данные из ID-токена (в том числе русские буквы)", () => {
	const payload = Buffer.from(JSON.stringify({ email: "a@b.com", name: "Павел" })).toString("base64url");
	assert.deepEqual(decodeJwtPayload(`xx.${payload}.yy`), { email: "a@b.com", name: "Павел" });
});

test("токен непонятного вида — ошибка", () => {
	assert.throws(() => decodeJwtPayload("not-a-token"));
});

// ---------- Безопасность страниц ----------

test("название приложения не может вставить на страницу свой код", () => {
	assert.equal(escapeHtml(`<script>alert("x")</script>&'`), "&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;&#38;&#39;");
});

test("PKCE: отпечаток по стандарту (пример из RFC 7636)", async () => {
	assert.equal(
		await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
		"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
	);
});

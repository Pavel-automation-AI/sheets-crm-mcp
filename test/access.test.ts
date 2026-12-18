// Automated sign-in tests: who is let into the CRM. Run: npm test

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

// ---------- List of allowed addresses ----------

test("address list: commas, spaces, case", () => {
	assert.deepEqual(parseAllowedEmails(" A@x.com, b@y.com;c@z.com\n"), ["a@x.com", "b@y.com", "c@z.com"]);
});

test("an empty list lets nobody in", () => {
	assert.deepEqual(parseAllowedEmails(undefined), []);
	assert.equal(isEmailAllowed("a@x.com", parseAllowedEmails("")), false);
});

test("an address on the list gets in, ignoring case", () => {
	assert.equal(isEmailAllowed("PAVEL@example.com", ["pavel@example.com"]), true);
});

test("an address not on the list is refused", () => {
	assert.equal(isEmailAllowed("stranger@example.com", ["pavel@example.com"]), false);
});

test("a look-alike address is not the same address", () => {
	const allowed = ["pavel@example.com"];
	assert.equal(isEmailAllowed("pavel@example.com.evil.com", allowed), false);
	assert.equal(isEmailAllowed("xpavel@example.com", allowed), false);
});

test("no address, no entry", () => {
	assert.equal(isEmailAllowed(undefined, ["pavel@example.com"]), false);
	assert.equal(isEmailAllowed("", ["pavel@example.com"]), false);
});

// ---------- Data from Google ----------

test("a valid Google token is accepted and the email is lower-cased", () => {
	assert.deepEqual(checkGoogleClaims(GOOD, CLIENT_ID, NOW), { ok: true, email: "pavel@example.com", userId: "1098765" });
});

test("the legacy iss value is accepted too", () => {
	assert.ok(checkGoogleClaims({ ...GOOD, iss: "accounts.google.com" }, CLIENT_ID, NOW).ok);
});

const BAD: [string, Record<string, unknown>][] = [
	["not issued by Google", { ...GOOD, iss: "https://evil.example" }],
	["issued to another app", { ...GOOD, aud: "other.apps.googleusercontent.com" }],
	["expired", { ...GOOD, exp: NOW - 1 }],
	["no expiry", { ...GOOD, exp: undefined }],
	["no user ID", { ...GOOD, sub: "" }],
	["no email", { ...GOOD, email: undefined }],
	["email not verified", { ...GOOD, email_verified: false }],
	['email_verified is the string "true", not true', { ...GOOD, email_verified: "true" }],
];

for (const [why, claims] of BAD) {
	test(`token rejected: ${why}`, () => {
		assert.equal(checkGoogleClaims(claims, CLIENT_ID, NOW).ok, false);
	});
}

test("reads the ID token payload (including non-Latin letters)", () => {
	const payload = Buffer.from(JSON.stringify({ email: "a@b.com", name: "José Müller" })).toString("base64url");
	assert.deepEqual(decodeJwtPayload(`xx.${payload}.yy`), { email: "a@b.com", name: "José Müller" });
});

test("a malformed token is an error", () => {
	assert.throws(() => decodeJwtPayload("not-a-token"));
});

// ---------- Page safety ----------

test("an app name cannot inject its own code into the page", () => {
	assert.equal(escapeHtml(`<script>alert("x")</script>&'`), "&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;&#38;&#39;");
});

test("PKCE: challenge matches the standard (RFC 7636 example)", async () => {
	assert.equal(
		await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
		"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
	);
});

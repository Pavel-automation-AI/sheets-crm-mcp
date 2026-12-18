// Who is let into the CRM. Logic with no network access, covered by automated tests.

/** The list of allowed addresses from the ALLOWED_EMAILS setting ("a@x.com, b@y.com"). */
export function parseAllowedEmails(value: string | undefined): string[] {
	return (value ?? "")
		.split(/[,;\s]+/)
		.map((e) => e.trim().toLowerCase())
		.filter(Boolean);
}

/** Only addresses on the list get in. An empty list lets nobody in. */
export function isEmailAllowed(email: string | undefined, allowed: string[]): boolean {
	if (!email) return false;
	return allowed.includes(email.trim().toLowerCase());
}

/** Extracts the payload of a Google ID token without checking its signature. */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
	const parts = jwt.split(".");
	if (parts.length !== 3) throw new Error("Google returned a token in an unexpected format");
	const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
	const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
	const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
	return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * Checks the person's details in a Google ID token.
 * The signature need not be checked: the token comes straight from Google over a secure
 * connection (OpenID Connect allows this). We do check that it was issued to our app,
 * has not expired, and that the email address is verified.
 */
export function checkGoogleClaims(
	claims: Record<string, unknown>,
	clientId: string,
	nowSeconds: number,
): { ok: true; email: string; userId: string } | { ok: false; reason: string } {
	if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") {
		return { ok: false, reason: "the token was not issued by Google" };
	}
	if (claims.aud !== clientId) return { ok: false, reason: "the token was issued to another app" };
	if (typeof claims.exp !== "number" || claims.exp < nowSeconds) return { ok: false, reason: "the token has expired" };
	if (typeof claims.sub !== "string" || !claims.sub) return { ok: false, reason: "the token has no user ID" };
	if (typeof claims.email !== "string" || !claims.email) return { ok: false, reason: "Google did not share the email address" };
	if (claims.email_verified !== true) return { ok: false, reason: "the Google email address is not verified" };
	return { ok: true, email: claims.email.toLowerCase(), userId: claims.sub };
}

/** Escapes text for insertion into an HTML page. */
export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** PKCE: turns a random string into a "fingerprint" for Google. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
	return btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

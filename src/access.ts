// Кого пускаем в CRM. Логика без обращения к интернету: её проверяют автотесты.

/** Список разрешённых адресов из настройки ALLOWED_EMAILS («a@x.com, b@y.com»). */
export function parseAllowedEmails(value: string | undefined): string[] {
	return (value ?? "")
		.split(/[,;\s]+/)
		.map((e) => e.trim().toLowerCase())
		.filter(Boolean);
}

/** Пускаем только адреса из списка. Пустой список = не пускаем никого. */
export function isEmailAllowed(email: string | undefined, allowed: string[]): boolean {
	if (!email) return false;
	return allowed.includes(email.trim().toLowerCase());
}

/** Достаёт содержимое (payload) из ID-токена Google, не проверяя подпись. */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
	const parts = jwt.split(".");
	if (parts.length !== 3) throw new Error("Google вернул токен непонятного вида");
	const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
	const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
	const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
	return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * Проверяет данные о человеке из ID-токена Google.
 * Подпись можно не проверять: токен получен напрямую от Google по защищённому
 * соединению (так разрешает стандарт OpenID Connect). Но проверяем, что он
 * выдан именно нашему приложению, не просрочен и что почта подтверждена.
 */
export function checkGoogleClaims(
	claims: Record<string, unknown>,
	clientId: string,
	nowSeconds: number,
): { ok: true; email: string; userId: string } | { ok: false; reason: string } {
	if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") {
		return { ok: false, reason: "токен выдан не Google" };
	}
	if (claims.aud !== clientId) return { ok: false, reason: "токен выдан другому приложению" };
	if (typeof claims.exp !== "number" || claims.exp < nowSeconds) return { ok: false, reason: "токен просрочен" };
	if (typeof claims.sub !== "string" || !claims.sub) return { ok: false, reason: "в токене нет ID пользователя" };
	if (typeof claims.email !== "string" || !claims.email) return { ok: false, reason: "Google не сообщил почту" };
	if (claims.email_verified !== true) return { ok: false, reason: "почта в Google не подтверждена" };
	return { ok: true, email: claims.email.toLowerCase(), userId: claims.sub };
}

/** Экранирует текст для вставки в HTML-страницу. */
export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** PKCE: из случайной строки делает «отпечаток» для Google. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
	return btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

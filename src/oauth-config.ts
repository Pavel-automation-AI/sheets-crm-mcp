// Настройки пропусков, которые сервер выдаёт claude.ai.
// Вынесены отдельно, чтобы автотесты проверяли ровно те же правила, что работают на сервере.

import { OAuthError, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider";
import { isEmailAllowed, parseAllowedEmails } from "./access";

/** Пропуск на запросы: 1 час. Потом claude.ai сам получает новый (продлевает). */
export const ACCESS_TOKEN_TTL = 60 * 60;

/** Вход живёт, пока им пользуются: 30 дней с последнего продления. */
export const REFRESH_TOKEN_IDLE_TTL = 30 * 24 * 60 * 60;

/** Можно ли продлить вход: почта всё ещё в списке ALLOWED_EMAILS. */
export function canRenew(props: { email?: unknown } | undefined, allowedEmails: string | undefined): boolean {
	const email = typeof props?.email === "string" ? props.email : undefined;
	return isEmailAllowed(email, parseAllowedEmails(allowedEmails));
}

/**
 * Вызывается при каждой выдаче пропуска. При продлении заново сверяем почту со списком.
 * Если почту убрали — ошибка invalid_grant: библиотека отзывает вход целиком,
 * и claude.ai придётся подключаться заново (а войти уже не получится).
 */
export const tokenExchangeCallback: NonNullable<OAuthProviderOptions<Env>["tokenExchangeCallback"]> = ({
	grantType,
	props,
	env,
}) => {
	if (grantType !== "refresh_token") return;
	if (!canRenew(props, env.ALLOWED_EMAILS)) {
		throw new OAuthError("invalid_grant", { description: "Доступ к CRM для этой почты закрыт" });
	}
};

export function providerOptions(
	base: string,
	handlers: Pick<OAuthProviderOptions<Env>, "apiHandler" | "defaultHandler">,
): OAuthProviderOptions<Env> {
	return {
		apiRoute: "/mcp",
		...handlers,
		authorizeEndpoint: "/authorize",
		tokenEndpoint: "/token",
		clientRegistrationEndpoint: "/register",
		clientIdMetadataDocumentEnabled: true,
		accessTokenTTL: ACCESS_TOKEN_TTL,
		refreshTokenTTL: REFRESH_TOKEN_IDLE_TTL,
		refreshTokenIdleTTL: REFRESH_TOKEN_IDLE_TTL,
		tokenExchangeCallback,
		resourceMetadata: {
			resource: `${base}/mcp`,
			authorization_servers: [base],
			resource_name: "Sheets CRM",
		},
	};
}

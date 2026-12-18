// Settings for the passes the server gives claude.ai.
// Kept separate so automated tests check exactly the rules that run on the server.

import { OAuthError, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider";
import { isEmailAllowed, parseAllowedEmails } from "./access";

/** Request pass: 1 hour. After that claude.ai gets a new one (renews it) by itself. */
export const ACCESS_TOKEN_TTL = 60 * 60;

/** The sign-in lives as long as it is used: 30 days from the last renewal. */
export const REFRESH_TOKEN_IDLE_TTL = 30 * 24 * 60 * 60;

/** Whether the sign-in can be renewed: the address is still in ALLOWED_EMAILS. */
export function canRenew(props: { email?: unknown } | undefined, allowedEmails: string | undefined): boolean {
	const email = typeof props?.email === "string" ? props.email : undefined;
	return isEmailAllowed(email, parseAllowedEmails(allowedEmails));
}

/**
 * Called every time a pass is issued. On renewal, the address is checked against the list again.
 * If it has been removed: invalid_grant, so the library revokes the whole sign-in and
 * claude.ai has to connect again (and signing in will no longer work).
 */
export const tokenExchangeCallback: NonNullable<OAuthProviderOptions<Env>["tokenExchangeCallback"]> = ({
	grantType,
	props,
	env,
}) => {
	if (grantType !== "refresh_token") return;
	if (!canRenew(props, env.ALLOWED_EMAILS)) {
		throw new OAuthError("invalid_grant", { description: "CRM access for this email address has been removed" });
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

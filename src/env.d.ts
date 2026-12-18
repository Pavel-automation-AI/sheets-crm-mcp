// Settings the server receives from Cloudflare (or from .dev.vars on your own computer).
declare namespace Cloudflare {
	interface Env {
		/** The whole Google service account JSON key on one line. Secret. */
		GOOGLE_SERVICE_ACCOUNT_KEY: string;
		/** Sheet ID: the part of the address between /d/ and /edit. Secret. */
		SPREADSHEET_ID: string;
		/** Name of the tab with contacts. */
		SHEET_NAME: string;

		/** Server address without a trailing "/": http://localhost:8787 or the Cloudflare address. */
		PUBLIC_URL: string;
		/** "Sign in with Google": Client ID from Google Cloud. Secret. */
		GOOGLE_OAUTH_CLIENT_ID: string;
		/** "Sign in with Google": Client secret from Google Cloud. Secret. */
		GOOGLE_OAUTH_CLIENT_SECRET: string;
		/** Who may sign in: Google addresses separated by commas. Secret. */
		ALLOWED_EMAILS: string;

		/** Storage for passes (KV). */
		OAUTH_KV: KVNamespace;
		/** Sign-in helpers, added by OAuthProvider. */
		OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
	}
}

interface Env extends Cloudflare.Env {}

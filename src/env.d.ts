// Какие настройки сервер получает от Cloudflare (или из .dev.vars на компьютере).
declare namespace Cloudflare {
	interface Env {
		/** Весь JSON-ключ служебного аккаунта Google одной строкой. Секрет. */
		GOOGLE_SERVICE_ACCOUNT_KEY: string;
		/** ID таблицы: часть адреса между /d/ и /edit. Секрет. */
		SPREADSHEET_ID: string;
		/** Название листа с контактами. */
		SHEET_NAME: string;

		/** Адрес сервера без «/» в конце: http://localhost:8787 или адрес на Cloudflare. */
		PUBLIC_URL: string;
		/** «Вход через Google»: Client ID из Google Cloud. Секрет. */
		GOOGLE_OAUTH_CLIENT_ID: string;
		/** «Вход через Google»: Client secret из Google Cloud. Секрет. */
		GOOGLE_OAUTH_CLIENT_SECRET: string;
		/** Кому можно входить: адреса Google через запятую. Секрет. */
		ALLOWED_EMAILS: string;

		/** Хранилище пропусков (KV). */
		OAUTH_KV: KVNamespace;
		/** Помощники входа, их добавляет OAuthProvider. */
		OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
	}
}

interface Env extends Cloudflare.Env {}

// Какие настройки сервер получает от Cloudflare (или из .dev.vars на компьютере).
declare namespace Cloudflare {
	interface Env {
		/** Весь JSON-ключ служебного аккаунта Google одной строкой. Секрет. */
		GOOGLE_SERVICE_ACCOUNT_KEY: string;
		/** ID таблицы: часть адреса между /d/ и /edit. Секрет. */
		SPREADSHEET_ID: string;
		/** Название листа с контактами. */
		SHEET_NAME: string;
	}
}

interface Env extends Cloudflare.Env {}

// Доступ к одной Google Таблице от имени служебного аккаунта («робота»).
// Умеет только ЧИТАТЬ строки и ДОБАВЛЯТЬ новую в конец.
// Функций удаления или изменения существующих строк нет.

import { SignJWT, importPKCS8 } from "jose";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

/** Сколько колонок читаем: A..F = Имя, Email, Телефон, Компания, Заметка, Дата добавления. */
export const LAST_COLUMN = "F";

export interface SheetConfig {
	spreadsheetId: string;
	sheetName: string;
	clientEmail: string;
	privateKey: string;
}

/** Достаёт и проверяет настройки. Если чего-то нет — понятная ошибка. */
export function loadConfig(env: Env): SheetConfig {
	if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error("Не задан секрет GOOGLE_SERVICE_ACCOUNT_KEY");
	if (!env.SPREADSHEET_ID) throw new Error("Не задан секрет SPREADSHEET_ID");
	if (!env.SHEET_NAME) throw new Error("Не задана настройка SHEET_NAME");

	let key: { client_email?: unknown; private_key?: unknown };
	try {
		key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY);
	} catch {
		throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY не похож на JSON-ключ Google");
	}
	if (typeof key.client_email !== "string" || typeof key.private_key !== "string") {
		throw new Error("В ключе Google нет client_email или private_key");
	}

	return {
		spreadsheetId: env.SPREADSHEET_ID.trim(),
		sheetName: env.SHEET_NAME,
		clientEmail: key.client_email,
		privateKey: key.private_key,
	};
}

// Пропуск от Google живёт час. Храним его, чтобы не просить новый на каждый запрос.
let cachedToken: { email: string; token: string; expiresAt: number } | undefined;

async function getAccessToken(cfg: SheetConfig): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	if (cachedToken && cachedToken.email === cfg.clientEmail && cachedToken.expiresAt - 60 > now) {
		return cachedToken.token;
	}

	const key = await importPKCS8(cfg.privateKey, "RS256");
	const assertion = await new SignJWT({ scope: SCOPE })
		.setProtectedHeader({ alg: "RS256", typ: "JWT" })
		.setIssuer(cfg.clientEmail)
		.setAudience(TOKEN_URL)
		.setIssuedAt(now)
		.setExpirationTime(now + 3600)
		.sign(key);

	const res = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
			assertion,
		}),
	});
	if (!res.ok) {
		throw new Error(`Google не выдал доступ (код ${res.status}): ${(await res.text()).slice(0, 300)}`);
	}
	const data = (await res.json()) as { access_token: string; expires_in: number };
	cachedToken = { email: cfg.clientEmail, token: data.access_token, expiresAt: now + data.expires_in };
	return data.access_token;
}

/** Имя листа в кавычках, чтобы работали пробелы и русские буквы. */
function sheetRange(sheetName: string, range: string): string {
	return `'${sheetName.replace(/'/g, "''")}'!${range}`;
}

/** Читает все строки с контактами (без строки заголовков). */
export async function readContactRows(cfg: SheetConfig): Promise<string[][]> {
	const token = await getAccessToken(cfg);
	const range = encodeURIComponent(sheetRange(cfg.sheetName, `A2:${LAST_COLUMN}`));
	const url = `${SHEETS_API}/${encodeURIComponent(cfg.spreadsheetId)}/values/${range}?majorDimension=ROWS`;

	const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
	if (!res.ok) {
		throw new Error(explainSheetsError(res.status, cfg, await res.text()));
	}
	const data = (await res.json()) as { values?: string[][] };
	return data.values ?? [];
}

/**
 * Добавляет одну строку в конец листа.
 * RAW = значения пишутся как простой текст: таблица НИКОГДА не выполнит их как формулу.
 */
export async function appendContactRow(cfg: SheetConfig, row: string[]): Promise<void> {
	const token = await getAccessToken(cfg);
	const range = encodeURIComponent(sheetRange(cfg.sheetName, `A:${LAST_COLUMN}`));
	const url =
		`${SHEETS_API}/${encodeURIComponent(cfg.spreadsheetId)}/values/${range}:append` +
		`?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

	const res = await fetch(url, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify({ majorDimension: "ROWS", values: [row] }),
	});
	if (!res.ok) {
		throw new Error(explainSheetsError(res.status, cfg, await res.text()));
	}
}

/** Переводит частые ошибки Google на понятный язык. */
function explainSheetsError(status: number, cfg: SheetConfig, body: string): string {
	if (status === 403) {
		return `Нет доступа к таблице. Откройте таблицу → «Настройки доступа» и добавьте ${cfg.clientEmail} как редактора.`;
	}
	if (status === 404) return "Таблица не найдена. Проверьте SPREADSHEET_ID.";
	if (status === 400 && body.includes("Unable to parse range")) {
		return `В таблице нет листа «${cfg.sheetName}». Проверьте название вкладки внизу таблицы.`;
	}
	return `Ошибка Google Таблиц (код ${status}): ${body.slice(0, 300)}`;
}

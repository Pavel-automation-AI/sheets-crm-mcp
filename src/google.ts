// Access to one Google Sheet on behalf of a service account (the "robot").
// It can only READ rows and APPEND a new row at the end.
// There are no functions that delete or change existing rows.

import { SignJWT, importPKCS8 } from "jose";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

/** Columns read: A..F = Name, Email, Phone, Company, Note, Date added. */
export const LAST_COLUMN = "F";

export interface SheetConfig {
	spreadsheetId: string;
	sheetName: string;
	clientEmail: string;
	privateKey: string;
}

/** Reads and validates the settings. Anything missing gives a clear error. */
export function loadConfig(env: Env): SheetConfig {
	if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error("The GOOGLE_SERVICE_ACCOUNT_KEY secret is not set");
	if (!env.SPREADSHEET_ID) throw new Error("The SPREADSHEET_ID secret is not set");
	if (!env.SHEET_NAME) throw new Error("The SHEET_NAME setting is not set");

	let key: { client_email?: unknown; private_key?: unknown };
	try {
		key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY);
	} catch {
		throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY does not look like a Google JSON key");
	}
	if (typeof key.client_email !== "string" || typeof key.private_key !== "string") {
		throw new Error("The Google key has no client_email or private_key");
	}

	return {
		spreadsheetId: env.SPREADSHEET_ID.trim(),
		sheetName: env.SHEET_NAME,
		clientEmail: key.client_email,
		privateKey: key.private_key,
	};
}

// A Google access token lives for an hour. Keep it so we don't request a new one on every call.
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
		throw new Error(`Google refused access (code ${res.status}): ${(await res.text()).slice(0, 300)}`);
	}
	const data = (await res.json()) as { access_token: string; expires_in: number };
	cachedToken = { email: cfg.clientEmail, token: data.access_token, expiresAt: now + data.expires_in };
	return data.access_token;
}

/** The tab name in quotes, so spaces and non-Latin letters work. */
function sheetRange(sheetName: string, range: string): string {
	return `'${sheetName.replace(/'/g, "''")}'!${range}`;
}

/** Reads all contact rows (without the header row). */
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
 * Appends one row at the end of the tab.
 * RAW = values are written as plain text: the sheet NEVER executes them as a formula.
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

/** Turns common Google errors into plain language. */
function explainSheetsError(status: number, cfg: SheetConfig, body: string): string {
	if (status === 403) {
		return `No access to the sheet. Open the sheet → Share and add ${cfg.clientEmail} as an Editor.`;
	}
	if (status === 404) return "Sheet not found. Check SPREADSHEET_ID.";
	if (status === 400 && body.includes("Unable to parse range")) {
		return `The sheet has no tab named "${cfg.sheetName}". Check the tab name at the bottom of the sheet.`;
	}
	return `Google Sheets error (code ${status}): ${body.slice(0, 300)}`;
}

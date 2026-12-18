// Helper for testing on your own computer.
// Creates the .dev.vars file with secrets (it is in .gitignore and never goes to git).
//
// Usage:
//   npm run setup-local -- "C:\path\to\key.json" "sheet link or its ID"

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [keyPath, sheet] = process.argv.slice(2);

function fail(message) {
	console.error(`\nError: ${message}\n`);
	console.error('Example: npm run setup-local -- "C:\\Users\\Me\\Documents\\crm-key.json" "https://docs.google.com/spreadsheets/d/.../edit"');
	process.exit(1);
}

if (!keyPath || !sheet) fail("give the path to the key file and the sheet link.");
if (!existsSync(keyPath)) fail(`key file not found: ${keyPath}`);

let key;
try {
	key = JSON.parse(readFileSync(keyPath, "utf8"));
} catch {
	fail("the key file does not look like JSON. Use the .json file downloaded from Google Cloud.");
}
if (key.type !== "service_account" || !key.client_email || !key.private_key) {
	fail("this is not a service account key (no client_email or private_key).");
}

// Take the ID from a link like https://docs.google.com/spreadsheets/d/<ID>/edit.
const match = sheet.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
const spreadsheetId = match ? match[1] : sheet.trim();
if (!/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) fail("could not work out the sheet ID.");

if (resolve(keyPath).startsWith(projectDir)) {
	console.warn("Warning: the key is inside the project folder. Better move it elsewhere, e.g. to Documents.");
}

// Keep the other settings (Google sign-in etc.) from the existing file.
const devVarsPath = resolve(projectDir, ".dev.vars");
const kept = existsSync(devVarsPath)
	? readFileSync(devVarsPath, "utf8")
			.split(/\r?\n/)
			.filter((line) => line.trim() && !line.startsWith("#"))
			.filter((line) => !/^(GOOGLE_SERVICE_ACCOUNT_KEY|SPREADSHEET_ID)=/.test(line))
	: [];

// Single quotes keep the JSON key exactly as it is.
const content =
	`# Local secrets. Do NOT share and do NOT add to git.\n` +
	`GOOGLE_SERVICE_ACCOUNT_KEY='${JSON.stringify(key)}'\n` +
	`SPREADSHEET_ID=${spreadsheetId}\n` +
	kept.map((line) => `${line}\n`).join("");

writeFileSync(devVarsPath, content, "utf8");
console.log("\nDone: created .dev.vars");
console.log(`Robot: ${key.client_email}`);
console.log("Remember to open the sheet → Share and add this address as an Editor.\n");

// Помощник для проверки на своём компьютере.
// Создаёт файл .dev.vars с секретами (он в .gitignore и в git не попадает).
//
// Запуск:
//   npm run setup-local -- "C:\путь\к\ключу.json" "ссылка на таблицу или её ID"

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [keyPath, sheet] = process.argv.slice(2);

function fail(message) {
	console.error(`\nОшибка: ${message}\n`);
	console.error('Пример: npm run setup-local -- "C:\\Users\\Me\\Documents\\crm-key.json" "https://docs.google.com/spreadsheets/d/.../edit"');
	process.exit(1);
}

if (!keyPath || !sheet) fail("нужно указать путь к файлу ключа и ссылку на таблицу.");
if (!existsSync(keyPath)) fail(`файл ключа не найден: ${keyPath}`);

let key;
try {
	key = JSON.parse(readFileSync(keyPath, "utf8"));
} catch {
	fail("файл ключа не похож на JSON. Нужен файл .json, скачанный из Google Cloud.");
}
if (key.type !== "service_account" || !key.client_email || !key.private_key) {
	fail("это не ключ служебного аккаунта (нет client_email или private_key).");
}

// Из ссылки https://docs.google.com/spreadsheets/d/<ID>/edit берём ID.
const match = sheet.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
const spreadsheetId = match ? match[1] : sheet.trim();
if (!/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) fail("не получилось понять ID таблицы.");

if (resolve(keyPath).startsWith(projectDir)) {
	console.warn("Внимание: ключ лежит внутри папки проекта. Лучше перенести его, например, в «Документы».");
}

// Остальные настройки (вход через Google и т.п.) из старого файла сохраняем.
const devVarsPath = resolve(projectDir, ".dev.vars");
const kept = existsSync(devVarsPath)
	? readFileSync(devVarsPath, "utf8")
			.split(/\r?\n/)
			.filter((line) => line.trim() && !line.startsWith("#"))
			.filter((line) => !/^(GOOGLE_SERVICE_ACCOUNT_KEY|SPREADSHEET_ID)=/.test(line))
	: [];

// Одинарные кавычки: так JSON-ключ сохраняется как есть, без искажений.
const content =
	`# Локальные секреты. НЕ отправлять никому и не добавлять в git.\n` +
	`GOOGLE_SERVICE_ACCOUNT_KEY='${JSON.stringify(key)}'\n` +
	`SPREADSHEET_ID=${spreadsheetId}\n` +
	kept.map((line) => `${line}\n`).join("");

writeFileSync(devVarsPath, content, "utf8");
console.log("\nГотово: создан файл .dev.vars");
console.log(`Робот: ${key.client_email}`);
console.log("Не забудьте открыть таблицу → «Настройки доступа» и добавить этот адрес как «Редактор».\n");

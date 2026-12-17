// Логика CRM без обращения к интернету: её легко проверять автотестами.

export interface Contact {
	name: string;
	email: string;
	phone: string;
	company: string;
	note: string;
	createdAt: string;
}

export const MAX_RESULTS = 20;

/** Строка таблицы → контакт. Порядок колонок: A..F. */
export function rowToContact(row: string[]): Contact {
	const cell = (i: number) => (row[i] ?? "").toString().trim();
	return {
		name: cell(0),
		email: cell(1),
		phone: cell(2),
		company: cell(3),
		note: cell(4),
		createdAt: cell(5),
	};
}

/** Приводит текст к одному виду: маленькие буквы, «ё» = «е», без лишних пробелов. */
export function normalize(text: string): string {
	return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

// ---------- Добавление контакта: проверки ----------

/** Что присылает claude.ai, когда просит добавить контакт. */
export interface NewContactInput {
	name: string;
	email?: string;
	phone?: string;
	company?: string;
	note?: string;
}

export const LIMITS = { name: 100, email: 254, phone: 30, company: 100, note: 1000 } as const;

const FIELD_NAMES: Record<keyof NewContactInput, string> = {
	name: "Имя",
	email: "Email",
	phone: "Телефон",
	company: "Компания",
	note: "Заметка",
};

// Простая и строгая проверка: что-то@что-то.домен, без пробелов.
const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

// Телефон: только цифры, пробелы, скобки, дефисы и «+» в самом начале.
const PHONE_RE = /^\+?[0-9 ()-]+$/;

/**
 * «Формула-ловушка»: текст, который таблица (или Excel после выгрузки в CSV)
 * может принять за формулу и выполнить. Такие значения не принимаем.
 */
export function looksLikeFormula(value: string): boolean {
	return /^[=+\-@\t\r]/.test(value);
}

/** Убирает лишние пробелы; переносы строк и табуляции в однострочных полях заменяет пробелом. */
function cleanLine(value: string | undefined): string {
	return (value ?? "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
}

function cleanNote(value: string | undefined): string {
	return (value ?? "")
		.replace(/\r\n?/g, "\n")
		.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
		.trim();
}

/** Сравниваем email без учёта регистра и пробелов. */
export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

export type ValidationResult =
	| { ok: true; contact: Omit<Contact, "createdAt"> }
	| { ok: false; errors: string[] };

/** Проверяет новый контакт. Возвращает либо чистые данные, либо список понятных ошибок. */
export function validateNewContact(input: NewContactInput): ValidationResult {
	const errors: string[] = [];
	const c = {
		name: cleanLine(input.name),
		email: normalizeEmail(cleanLine(input.email)),
		phone: cleanLine(input.phone),
		company: cleanLine(input.company),
		note: cleanNote(input.note),
	};

	if (!c.name) errors.push("Имя обязательно.");
	if (!c.email && !c.phone) errors.push("Нужен хотя бы email или телефон.");

	for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
		if (c[key].length > LIMITS[key]) {
			errors.push(`${FIELD_NAMES[key]}: слишком длинно (максимум ${LIMITS[key]} символов).`);
		}
	}

	for (const key of ["name", "email", "company", "note"] as const) {
		if (c[key] && looksLikeFormula(c[key])) {
			errors.push(`${FIELD_NAMES[key]}: не может начинаться с символов = + - @ (таблица примет это за формулу).`);
		}
	}

	if (c.email && !EMAIL_RE.test(c.email)) {
		errors.push(`Email «${c.email}» записан неправильно. Пример: ivan@company.com`);
	}

	if (c.phone) {
		const digits = c.phone.replace(/\D/g, "").length;
		if (!PHONE_RE.test(c.phone)) {
			errors.push("Телефон: можно только цифры, пробелы, скобки, дефисы и «+» в начале.");
		} else if (digits < 5 || digits > 15) {
			errors.push("Телефон: должно быть от 5 до 15 цифр.");
		}
	}

	return errors.length ? { ok: false, errors } : { ok: true, contact: c };
}

/** Ищет контакт с таким же email среди строк таблицы. */
export function findByEmail(rows: string[][], email: string): Contact | undefined {
	const target = normalizeEmail(email);
	if (!target) return undefined;
	return rows.map(rowToContact).find((c) => normalizeEmail(c.email) === target);
}

/** Контакт → строка таблицы в порядке колонок A..F. */
export function contactToRow(c: Contact): string[] {
	return [c.name, c.email, c.phone, c.company, c.note, c.createdAt];
}

/** Дата добавления в понятном виде: 2026-12-17 14:05 UTC. */
export function formatCreatedAt(date: Date): string {
	return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Ищет часть текста в имени, email или компании. */
export function searchContacts(
	rows: string[][],
	query: string,
	limit = MAX_RESULTS,
): { matches: Contact[]; total: number } {
	const needle = normalize(query);
	const all = rows
		.map(rowToContact)
		.filter((c) => c.name || c.email || c.company)
		.filter((c) => [c.name, c.email, c.company].some((field) => normalize(field).includes(needle)));
	return { matches: all.slice(0, limit), total: all.length };
}

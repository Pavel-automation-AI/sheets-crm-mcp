// CRM logic with no network access, so it is easy to cover with automated tests.

export interface Contact {
	name: string;
	email: string;
	phone: string;
	company: string;
	note: string;
	createdAt: string;
}

export const MAX_RESULTS = 20;

/** Sheet row → contact. Column order: A..F. */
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

/** Normalizes text: lower case, Cyrillic «ё» = «е», no extra whitespace. */
export function normalize(text: string): string {
	return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

// ---------- Adding a contact: checks ----------

/** What claude.ai sends when it asks to add a contact. */
export interface NewContactInput {
	name: string;
	email?: string;
	phone?: string;
	company?: string;
	note?: string;
}

export const LIMITS = { name: 100, email: 254, phone: 30, company: 100, note: 1000 } as const;

const FIELD_NAMES: Record<keyof NewContactInput, string> = {
	name: "Name",
	email: "Email",
	phone: "Phone",
	company: "Company",
	note: "Note",
};

// Simple and strict: something@something.domain, no spaces.
const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

// Phone: digits, spaces, brackets, hyphens only, and a "+" at the very start.
const PHONE_RE = /^\+?[0-9 ()-]+$/;

/**
 * "Formula trap": text that Google Sheets (or Excel, after a CSV export)
 * could treat as a formula and execute. Such values are rejected.
 */
export function looksLikeFormula(value: string): boolean {
	return /^[=+\-@\t\r]/.test(value);
}

/** Trims extra whitespace; line breaks and tabs in single-line fields become spaces. */
function cleanLine(value: string | undefined): string {
	return (value ?? "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
}

function cleanNote(value: string | undefined): string {
	return (value ?? "")
		.replace(/\r\n?/g, "\n")
		.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
		.trim();
}

/** Emails are compared ignoring case and surrounding spaces. */
export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

export type ValidationResult =
	| { ok: true; contact: Omit<Contact, "createdAt"> }
	| { ok: false; errors: string[] };

/** Validates a new contact. Returns either clean data or a list of readable errors. */
export function validateNewContact(input: NewContactInput): ValidationResult {
	const errors: string[] = [];
	const c = {
		name: cleanLine(input.name),
		email: normalizeEmail(cleanLine(input.email)),
		phone: cleanLine(input.phone),
		company: cleanLine(input.company),
		note: cleanNote(input.note),
	};

	if (!c.name) errors.push("Name is required.");
	if (!c.email && !c.phone) errors.push("An email or a phone number is required.");

	for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
		if (c[key].length > LIMITS[key]) {
			errors.push(`${FIELD_NAMES[key]}: too long (${LIMITS[key]} characters max).`);
		}
	}

	for (const key of ["name", "email", "company", "note"] as const) {
		if (c[key] && looksLikeFormula(c[key])) {
			errors.push(`${FIELD_NAMES[key]}: must not start with = + - @ (the sheet would treat it as a formula).`);
		}
	}

	if (c.email && !EMAIL_RE.test(c.email)) {
		errors.push(`Email "${c.email}" is not valid. Example: john@company.com`);
	}

	if (c.phone) {
		const digits = c.phone.replace(/\D/g, "").length;
		if (!PHONE_RE.test(c.phone)) {
			errors.push('Phone: only digits, spaces, brackets, hyphens and a leading "+" are allowed.');
		} else if (digits < 5 || digits > 15) {
			errors.push("Phone: must have 5 to 15 digits.");
		}
	}

	return errors.length ? { ok: false, errors } : { ok: true, contact: c };
}

/** Finds a contact with the same email among the sheet rows. */
export function findByEmail(rows: string[][], email: string): Contact | undefined {
	const target = normalizeEmail(email);
	if (!target) return undefined;
	return rows.map(rowToContact).find((c) => normalizeEmail(c.email) === target);
}

/** Contact → sheet row, in column order A..F. */
export function contactToRow(c: Contact): string[] {
	return [c.name, c.email, c.phone, c.company, c.note, c.createdAt];
}

/** Human-readable date added: 2026-12-17 14:05 UTC. */
export function formatCreatedAt(date: Date): string {
	return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Searches for part of the text in the name, email or company. */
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

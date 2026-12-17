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

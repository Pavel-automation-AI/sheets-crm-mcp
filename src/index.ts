// MCP-сервер: то, с чем разговаривает claude.ai.
// ШАГ 3: поиск и добавление контактов. Вход только через Google и только для адресов из ALLOWED_EMAILS.

import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
	LIMITS,
	MAX_RESULTS,
	contactToRow,
	findByEmail,
	formatCreatedAt,
	searchContacts,
	validateNewContact,
} from "./contacts";
import { appendContactRow, loadConfig, readContactRows } from "./google";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { isEmailAllowed, parseAllowedEmails } from "./access";
import { authHandler, type AuthProps } from "./auth";

function textResult(text: string, isError = false) {
	return { content: [{ type: "text" as const, text }], isError };
}

function createServer() {
	const server = new McpServer({ name: "Sheets CRM", version: "0.1.0" });

	server.registerTool(
		"search_contacts",
		{
			title: "Поиск контактов",
			description:
				`Ищет контакты в CRM (Google Таблица) по части имени, email или названия компании. ` +
				`Регистр букв не важен. Возвращает не больше ${MAX_RESULTS} совпадений.`,
			inputSchema: z.object({
				query: z
					.string()
					.trim()
					.min(2, "Запрос должен быть не короче 2 символов")
					.max(100, "Запрос слишком длинный (максимум 100 символов)")
					.describe("Часть имени, email или названия компании"),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ query }) => {
			try {
				const rows = await readContactRows(loadConfig(env));
				const { matches, total } = searchContacts(rows, query);
				if (total === 0) return textResult(`Ничего не найдено по запросу «${query}».`);
				const more = total > matches.length ? ` Показаны первые ${matches.length}, уточните запрос.` : "";
				return textResult(`Найдено: ${total}.${more}\n${JSON.stringify(matches, null, 2)}`);
			} catch (err) {
				console.error("search_contacts failed:", err);
				return textResult(err instanceof Error ? err.message : "Неизвестная ошибка", true);
			}
		},
	);

	const optionalText = (max: number, what: string) =>
		z.string().max(max * 2, `${what}: слишком длинно`).optional().describe(what);

	server.registerTool(
		"add_contact",
		{
			title: "Добавить контакт",
			description:
				"Добавляет новый контакт в CRM (новая строка в конце Google Таблицы). " +
				"Нужно имя и хотя бы email или телефон. Если контакт с таким email уже есть, " +
				"ничего не добавляет и возвращает найденный контакт. Существующие строки не меняет.",
			inputSchema: z.object({
				name: z.string().max(LIMITS.name * 2, "Имя слишком длинное").describe("Имя контакта (обязательно)"),
				email: optionalText(LIMITS.email, "Email"),
				phone: optionalText(LIMITS.phone, "Телефон, например +380 67 123 45 67"),
				company: optionalText(LIMITS.company, "Название компании"),
				note: optionalText(LIMITS.note, "Заметка"),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
		},
		async (input) => {
			const checked = validateNewContact(input);
			if (!checked.ok) {
				return textResult(`Контакт не добавлен:\n- ${checked.errors.join("\n- ")}`, true);
			}
			try {
				const cfg = loadConfig(env);
				if (checked.contact.email) {
					const existing = findByEmail(await readContactRows(cfg), checked.contact.email);
					if (existing) {
						return textResult(
							`Контакт не добавлен: email ${checked.contact.email} уже есть в CRM.\n` +
								JSON.stringify(existing, null, 2),
							true,
						);
					}
				}
				const contact = { ...checked.contact, createdAt: formatCreatedAt(new Date()) };
				await appendContactRow(cfg, contactToRow(contact));
				return textResult(`Контакт добавлен.\n${JSON.stringify(contact, null, 2)}`);
			} catch (err) {
				console.error("add_contact failed:", err);
				return textResult(err instanceof Error ? err.message : "Неизвестная ошибка", true);
			}
		},
	);

	return server;
}

const handler = createMcpHandler(createServer);

/** Сюда попадают только запросы с действующим пропуском (его проверяет OAuthProvider). */
const mcpHandler = {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		// Ещё раз сверяем почту со списком: если человека убрали из ALLOWED_EMAILS,
		// его старый пропуск сразу перестаёт работать.
		const props = (ctx as ExecutionContext & { props?: Partial<AuthProps> }).props;
		if (!isEmailAllowed(props?.email, parseAllowedEmails(env.ALLOWED_EMAILS))) {
			return new Response("Доступ к CRM запрещён", { status: 403 });
		}
		return handler(request, env, ctx);
	},
};

if (!env.PUBLIC_URL) throw new Error("Не задана настройка PUBLIC_URL (адрес сервера, например http://localhost:8787)");
const base = env.PUBLIC_URL.replace(/\/+$/, "");

export default new OAuthProvider<Env>({
	apiRoute: "/mcp",
	apiHandler: mcpHandler,
	defaultHandler: authHandler,
	authorizeEndpoint: "/authorize",
	tokenEndpoint: "/token",
	clientRegistrationEndpoint: "/register",
	clientIdMetadataDocumentEnabled: true,
	resourceMetadata: {
		resource: `${base}/mcp`,
		authorization_servers: [base],
		resource_name: "Sheets CRM",
	},
});

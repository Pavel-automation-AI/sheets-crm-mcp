// MCP-сервер: то, с чем разговаривает claude.ai.
// ШАГ 1: только поиск и пока БЕЗ защиты. Запускать только у себя на компьютере.

import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { MAX_RESULTS, searchContacts } from "./contacts";
import { loadConfig, readContactRows } from "./google";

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

	return server;
}

const handler = createMcpHandler(createServer);

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;

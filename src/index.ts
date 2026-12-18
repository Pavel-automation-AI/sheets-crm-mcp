// MCP server: the endpoint claude.ai talks to.
// Searches and adds contacts. Sign-in only through Google, and only for addresses in ALLOWED_EMAILS.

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
import { providerOptions } from "./oauth-config";

function textResult(text: string, isError = false) {
	return { content: [{ type: "text" as const, text }], isError };
}

function createServer() {
	const server = new McpServer({ name: "Sheets CRM", version: "0.1.0" });

	server.registerTool(
		"search_contacts",
		{
			title: "Search contacts",
			description:
				`Searches the CRM (a Google Sheet) for contacts by part of the name, email or company name. ` +
				`Case-insensitive. Returns at most ${MAX_RESULTS} matches.`,
			inputSchema: z.object({
				query: z
					.string()
					.trim()
					.min(2, "The query must be at least 2 characters long")
					.max(100, "The query is too long (100 characters max)")
					.describe("Part of a name, email or company name"),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ query }) => {
			try {
				const rows = await readContactRows(loadConfig(env));
				const { matches, total } = searchContacts(rows, query);
				if (total === 0) return textResult(`No contacts found for "${query}".`);
				const more = total > matches.length ? ` Showing the first ${matches.length}; narrow the query.` : "";
				return textResult(`Found: ${total}.${more}\n${JSON.stringify(matches, null, 2)}`);
			} catch (err) {
				console.error("search_contacts failed:", err);
				return textResult(err instanceof Error ? err.message : "Unknown error", true);
			}
		},
	);

	const optionalText = (max: number, what: string) =>
		z.string().max(max * 2, `${what}: too long`).optional().describe(what);

	server.registerTool(
		"add_contact",
		{
			title: "Add contact",
			description:
				"Adds a new contact to the CRM (a new row at the end of the Google Sheet). " +
				"Requires a name and at least an email or a phone number. If a contact with the same email " +
				"already exists, adds nothing and returns the existing contact. Never changes existing rows.",
			inputSchema: z.object({
				name: z.string().max(LIMITS.name * 2, "Name is too long").describe("Contact name (required)"),
				email: optionalText(LIMITS.email, "Email"),
				phone: optionalText(LIMITS.phone, "Phone, e.g. +1 210 555 0101"),
				company: optionalText(LIMITS.company, "Company name"),
				note: optionalText(LIMITS.note, "Note"),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
		},
		async (input) => {
			const checked = validateNewContact(input);
			if (!checked.ok) {
				return textResult(`Contact not added:\n- ${checked.errors.join("\n- ")}`, true);
			}
			try {
				const cfg = loadConfig(env);
				if (checked.contact.email) {
					const existing = findByEmail(await readContactRows(cfg), checked.contact.email);
					if (existing) {
						return textResult(
							`Contact not added: ${checked.contact.email} is already in the CRM.\n` +
								JSON.stringify(existing, null, 2),
							true,
						);
					}
				}
				const contact = { ...checked.contact, createdAt: formatCreatedAt(new Date()) };
				await appendContactRow(cfg, contactToRow(contact));
				return textResult(`Contact added.\n${JSON.stringify(contact, null, 2)}`);
			} catch (err) {
				console.error("add_contact failed:", err);
				return textResult(err instanceof Error ? err.message : "Unknown error", true);
			}
		},
	);

	return server;
}

const handler = createMcpHandler(createServer);

/** Only requests with a valid pass get here (OAuthProvider checks it). */
const mcpHandler = {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		// Check the address against the list once more: if someone is removed from
		// ALLOWED_EMAILS, their existing pass stops working immediately.
		const props = (ctx as ExecutionContext & { props?: Partial<AuthProps> }).props;
		if (!isEmailAllowed(props?.email, parseAllowedEmails(env.ALLOWED_EMAILS))) {
			return new Response("Access to the CRM is denied", { status: 403 });
		}
		return handler(request, env, ctx);
	},
};

if (!env.PUBLIC_URL) throw new Error("PUBLIC_URL is not set (the server address, e.g. http://localhost:8787)");
const base = env.PUBLIC_URL.replace(/\/+$/, "");

export default new OAuthProvider<Env>(providerOptions(base, { apiHandler: mcpHandler, defaultHandler: authHandler }));

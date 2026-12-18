// Подготовка автотестов: позволяет запускать код сервера в обычном Node.js.
//  - «cloudflare:workers» (есть только на Cloudflare) подменяется простой заглушкой;
//  - импорты без расширения («./access») находят файлы .ts.

import { registerHooks } from "node:module";

const STUB = `
export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
export const env = {};
`;

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === "cloudflare:workers") {
			return { url: "stub:cloudflare-workers", shortCircuit: true };
		}
		if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.endsWith(".ts")) {
			return nextResolve(`${specifier}.ts`, context);
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url === "stub:cloudflare-workers") {
			return { format: "module", source: STUB, shortCircuit: true };
		}
		return nextLoad(url, context);
	},
});

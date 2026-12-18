// Test setup: lets the server code run in plain Node.js.
//  - "cloudflare:workers" (only available on Cloudflare) is replaced with a simple stub;
//  - imports without an extension ("./access") resolve to .ts files.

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

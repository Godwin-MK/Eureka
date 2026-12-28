import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "eureka",
		compatibilityDate: "2026-12-17",
		entrypoint,
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		triggers: [
			{ type: "fetch", pattern: "pos.eraugher.site/*", zone: "eraugher.site" },
		],
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		env: {
			WORLD: bindings.text("World"),
			DB: bindings.d1({ name: "Eureka" }),
		},
	},
});
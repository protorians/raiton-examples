import type {Application} from "raiton/core"

const startedAt = Date.now()

/**
 * Declarative routes registered outside a controller.
 *
 * Manual routes are practical for infrastructure endpoints (health, ping,
 * webhooks) that do not deserve an artifact. They receive the raw request
 * context and may return any JSON-serialisable value.
 */
export function registerRootRoutes(app: Application): void {
    app.get("/ping", () => ({
        pong: true,
        timestamp: new Date().toISOString(),
    }))

    app.get("/health", () => ({
        status: "ok",
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        runtime: "bun",
    }))
}

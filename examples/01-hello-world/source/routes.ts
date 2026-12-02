import type {Application} from "raiton/core"

/**
 * Routes déclaratives en dehors d'un contrôleur. Utile pour les endpoints
 * très simples (santé, ping, webhook) qui n'ont pas besoin d'un artifact.
 */
export function registerRootRoutes(app: Application): void {
    app.get("/ping", () => ({pong: true, timestamp: new Date().toISOString()}))
}

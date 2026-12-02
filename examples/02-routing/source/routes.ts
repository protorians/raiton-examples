import type {Application} from "raiton/core"

/**
 * Routes manuelles : accès direct au contexte de requête, sans contrôleur.
 */
export function registerRootRoutes(app: Application): void {
    app.get("/time", () => ({now: new Date().toISOString()}))

    app.get("/echo/:id", (context: any) => ({
        id: context.params?.id,
        query: context.req?.query ?? {},
    }))
}

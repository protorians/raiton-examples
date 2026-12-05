import type {Application} from "raiton/core"

/**
 * Manual routes registered outside a controller.
 *
 * They receive the raw request context: `context.params` contains the
 * request-scoped path parameters and `context.req.query` the parsed query
 * string. No decorator or artifact is involved.
 */
export function registerRootRoutes(app: Application): void {
    app.get("/time", () => ({now: new Date().toISOString()}))

    app.get("/echo/:id", (context: any) => ({
        id: context.params?.id,
        query: context.req?.query ?? {},
    }))

    // Multiple parameters are extracted in path order; each one is a string.
    // A request missing a segment does not match this route at all.
    app.get("/echo/:id/:section", (context: any) => ({
        id: context.params?.id,
        section: context.params?.section,
        query: context.req?.query ?? {},
    }))
}

import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5734),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // Aucun plugin ni contrôleur n'est monté à la main.
    // - `@raiton/i18n` est découvert via `package.json#raiton.artifacts`.
    // - `ReportController`, le middleware, les hooks et `localAuditPlugin`
    //   viennent de `source/artifacts.bridge.ts`.
    // - `BridgeController` est découvert par le scan (`.controller.ts`).
    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — Artifact Bridge",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

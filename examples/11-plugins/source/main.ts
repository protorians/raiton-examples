import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"
import {internalPlugin, secureInternalPlugin} from "./plugins/internal-routes.ts"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5721),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // `TelemetryPlugin` et `AnalyticsPlugin` sont découverts par le scan
    // (`*.plugin.ts`). `internalPlugin` montre l'enregistrement explicite ;
    // `secureInternalPlugin` ajoute un middleware bloquant dans son propre scope.
    app.register(internalPlugin)
    app.register(secureInternalPlugin)

    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — Plugins",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

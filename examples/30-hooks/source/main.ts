import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5730),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // `*.hook.ts` et `*.plugin.ts` sont découverts par le scanner. Les hooks
    // d'artefacts sont montés avant la compilation des contrôleurs.
    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — Hooks",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

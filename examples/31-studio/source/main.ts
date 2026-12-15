import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5731),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // Aucun `app.register(StudioPlugin)` manuel : `@raiton/studio` déclare
    // `raiton.artifacts` dans son package.json. Le bridge de package découvre
    // StudioPlugin (idempotent) et le thread le monte avant l'ouverture du
    // serveur. `packageAllowlist` limite la découverte à ce Bolt.
    //
    // En parallèle, le scan local découvre `source/studio/studio-workspace.plugin.ts`
    // (`*.plugin.ts`) : ce plugin monte le workspace préchargé (SPA + API
    // complètes sous `/studio`) et réinstalle son kernel sur `onStart`.

    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — Studio",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

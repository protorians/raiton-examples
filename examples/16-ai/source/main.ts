import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5740),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // Aucun montage manuel de @raiton/ai : le package déclare
    // `raiton.artifacts` dans son package.json. Le bridge Raiton découvre
    // AiPlugin et les surfaces du module.
    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — AI gateway",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

import "reflect-metadata"
import {Application, RaitonConfig} from "raiton/core"
import {openApiPlugin, RuntimeType} from "raiton/framework"
import type {ThreadInterface} from "raiton/types"
import {configureCqrsExample} from "./tickets/cqrs.setup.ts"

export default async (thread: ThreadInterface) => {
    const project = RaitonConfig.toObject()
    const app = new Application({
        port: Number(process.env.PORT ?? project.port ?? 5725),
        prefix: project.prefix ?? "/api",
        hostname: project.hostname,
        pathname: project.pathname,
    })

    // Les middlewares CQRS par défaut sont installés par Application quand
    // `cqrs.enabled` est vrai. On ajoute l'idempotence applicative.
    configureCqrsExample()

    // Les handlers `*.command-handler.ts` et `*.query-handler.ts` sont
    // découverts par le scan et enregistrés avant l'ouverture du serveur.
    if (process.env.NODE_ENV !== "production") {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: "Raiton Examples — CQRS",
            version: "0.1.0",
        }))
    }

    return await thread.setup({
        application: app,
        runtime: RuntimeType.Bun,
    }).run()
}

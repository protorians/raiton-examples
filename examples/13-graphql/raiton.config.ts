import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5723,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "resolver"],
    },
    observability: {
        mode: "off",
    },
    validation: {
        responses: "auto",
    },
    devPage: {
        enabled: true,
    },
    mcp: {
        exposeDestructive: false,
    },
    graphql: {
        enabled: true,
        path: "/graphql",
        graphiql: "auto",
        introspection: "auto",
        limits: {
            depth: 10,
            complexity: 1_000,
            aliases: 50,
            timeoutMs: 5_000,
        },
        subscriptions: {
            enabled: false,
            transports: ["sse"],
        },
    },
})

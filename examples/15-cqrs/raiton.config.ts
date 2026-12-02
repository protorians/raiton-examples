import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5725,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "command-handler", "query-handler"],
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
    cqrs: {
        enabled: true,
        maxDepth: 8,
        timeoutMs: 5_000,
        idempotency: {
            enabled: true,
            ttlMs: 60_000,
        },
        events: {
            enabled: false,
            outbox: false,
        },
        async: {
            enabled: true,
            transport: "inline",
        },
    },
})

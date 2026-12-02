import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5724,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "processor", "job"],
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
    bull: {
        enabled: true,
        // Sans `connection`, le backend mémoire est utilisé. Aucun Redis requis.
        prefix: "raiton:examples",
        defaultJobOptions: {
            attempts: 3,
            backoff: {type: "fixed", delay: 100},
        },
        queues: {
            emails: {concurrency: 2},
            reports: {concurrency: 1},
        },
        health: {enabled: false},
        shutdownTimeoutMs: 2_000,
    },
})

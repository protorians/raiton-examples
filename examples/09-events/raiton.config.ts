import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5719,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "event", "event-contract", "subscriber"],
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
    events: {
        enabled: true,
        defaultTransport: "memory",
        serviceName: "raiton-examples-events",
        retry: {
            attempts: 3,
            backoff: "exponential",
            baseDelayMs: 200,
            maxDelayMs: 2_000,
            jitter: true,
        },
        dlq: {
            enabled: true,
        },
        idempotency: {
            enabled: true,
            ttlMs: 86_400_000,
        },
    },
})

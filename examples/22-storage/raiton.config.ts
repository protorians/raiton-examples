import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5746,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp"],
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
    storage: {
        enabled: true,
        mode: "single",
        providers: {
            default: "memory",
            allowMemory: true,
            list: {memory: {kind: "memory"}},
        },
        presign: {
            secretEnv: "RAITON_STORAGE_PRESIGN_SECRET",
            ttlSeconds: 900,
            maxTtlSeconds: 86_400,
        },
    },
})

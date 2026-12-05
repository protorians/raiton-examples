import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5744,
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
    knowledge: {
        enabled: true,
        mode: "single",
        embeddings: {
            provider: "deterministic",
            model: "raiton-hash",
            version: "1",
            dimensions: 64,
        },
        vectorStores: {
            provider: "memory",
            collection: "default",
            metric: "cosine",
        },
    },
})

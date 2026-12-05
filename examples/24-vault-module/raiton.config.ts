import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5747,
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
    vault: {
        enabled: true,
        mode: "single",
        // Seules les capacités réellement implémentées sont activées : les
        // capacités déclarées mais non livrées échouent volontairement.
        capabilities: ["keys", "kms", "envelope", "audit"],
    },
})

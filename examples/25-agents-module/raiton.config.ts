import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5748,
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
    // Configuration lue par AgentsPlugin. Le modèle `fake-agent` est
    // déterministe et ne demande aucun fournisseur externe.
    agents: {
        enabled: true,
        mode: "single",
    },
})

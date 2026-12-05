import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5740,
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
    // Configuration lue par AiPlugin. Le provider `fake` rend l'exemple
    // déterministe et ne demande aucune clé API.
    ai: {
        enabled: true,
        defaultProvider: "fake",
        defaultModel: "fake-chat",
        capabilities: [
            "providers",
            "models",
            "routing",
            "prompts",
            "tools",
            "guardrails",
            "usage",
            "cache",
        ],
    },
})

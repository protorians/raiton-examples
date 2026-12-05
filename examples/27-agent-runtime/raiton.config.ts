import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5727,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "agent", "repository", "dto"],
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
    ai: {
        enabled: true,
        provider: "demo",
        model: "demo-1",
    },
    agents: {
        enabled: true,
        maxSteps: 8,
        defaultProvider: "demo",
        defaultModel: "demo-1",
    },
    vault: {
        enabled: false,
    },
})

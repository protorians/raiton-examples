import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5742,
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
    compliance: {
        enabled: true,
        mode: "single",
        capabilities: [
            "data-classification",
            "retention",
            "dsr",
            "policies",
            "evidence",
            "reports",
            "frameworks",
            "data-residency",
        ],
    },
})

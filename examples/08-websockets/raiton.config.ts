import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5718,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "socket"],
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
})

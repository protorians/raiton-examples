import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5728,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "dto", "entity"],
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
    vault: {
        enabled: true,
        provider: "local",
        masterKeyEnv: "RAITON_VAULT_MASTER_KEY",
        defaultKeyId: "example",
        keyPrefix: "example",
    },
})

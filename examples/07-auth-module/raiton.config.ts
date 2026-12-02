import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5717,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "repository", "dto", "mcp", "plugin"],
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
    auth: {
        enabled: true,
        defaultStrategy: "jwt",
        challenge: "bearer",
        strategies: {
            jwt: {
                type: "jwt",
                // Vérificateur fourni par @raiton/auth : il valide les
                // access tokens émis par le module (sessions durables).
                verify: "auth.jwt.verify",
            },
        },
        roles: {
            source: "roles",
            match: "exact",
        },
        scopes: {
            source: "scopes",
            separator: " ",
            match: "exact",
        },
    },
})

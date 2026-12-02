import {defineConfigSync} from "raiton/core"
import {JWT_AUDIENCE, JWT_ISSUER, JWT_SECRET_ENV} from "./source/auth/auth.constants.ts"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5716,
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
    auth: {
        enabled: true,
        defaultStrategy: "jwt",
        challenge: "bearer",
        strategies: {
            jwt: {
                type: "jwt",
                secretEnv: JWT_SECRET_ENV,
                algorithms: ["HS256"],
                issuer: JWT_ISSUER,
                audience: JWT_AUDIENCE,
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

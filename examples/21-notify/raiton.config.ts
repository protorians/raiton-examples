import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5745,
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
    notify: {
        enabled: true,
        mode: "single",
        defaultLocale: "fr",
        defaultChannels: ["email", "in-app"],
        // `inbound` est volontairement désactivé : il exigerait un secret
        // HMAC. L'exemple se concentre sur les templates et la livraison.
        capabilities: [
            "email",
            "sms",
            "push",
            "in-app",
            "templates",
            "preferences",
            "digests",
        ],
        // start === end désactive les heures calmes pour la démo.
        quietHours: {start: "00:00", end: "00:00", timeZone: "UTC"},
    },
})

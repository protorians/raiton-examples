import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5729,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "kit", "dto"],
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
    kits: {
        enabled: true,
        install: ["commerce"],
        kits: {
            commerce: {
                capabilities: {
                    catalog: true,
                    checkout: true,
                    subscriptions: false,
                },
            },
            helpdesk: {enabled: true},
        },
    },
})

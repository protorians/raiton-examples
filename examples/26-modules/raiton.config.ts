import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5726,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "module", "dto"],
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
    modules: {
        enabled: true,
        strict: false,
        // Only these modules are installed at startup. `audit` is a class
        // `@Module()`, `notifications` and `analytics` use `defineModule()`.
        install: ["notifications", "audit", "analytics"],
        modules: {
            notifications: {
                capabilities: ["email", "sms"],
                options: {
                    from: "noreply@example.com",
                },
            },
            audit: true,
            analytics: {
                // Without this endpoint the module reports `degraded`; see
                // `MemoryAnalyticsAdapter.health()`.
                options: {
                    endpoint: "https://analytics.example.com/collect",
                },
            },
        },
    },
})

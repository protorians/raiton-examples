import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5731,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "dto", "plugin"],
        // Package bridge: `@raiton/studio` exposes `package.json#raiton.artifacts`,
        // so StudioPlugin is discovered instead of registered by hand.
        packages: true,
        packageAllowlist: ["@raiton/studio"],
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
    studio: {
        enabled: true,
        basePath: "/studio",
        auth: {
            mode: "loopback",
        },
        // Every capability is enabled so the example exercises the full console.
        capabilities: {
            crud: true,
            dataExplorer: true,
            inspectors: true,
            playground: true,
            agentConsole: true,
            seeds: true,
            pipelines: true,
            debugTools: true,
            observability: true,
            database: true,
            hub: true,
            architecture: true,
        },
        observability: {
            scrapeIntervalMs: 5000,
            historyMinutes: 15,
        },
        // Demo-only write switch: Studio still requires studio:db:write, an
        // explicit confirmation and a development/test environment.
        database: {
            source: "project-orm",
            readOnly: false,
            allowWrite: true,
            maxRows: 1000,
            timeoutMs: 5000,
        },
        architecture: {
            rootDir: ".",
            maxFiles: 4000,
        },
        ui: {
            defaultLocale: "en",
            locales: ["en", "zh-CN", "hi", "es", "fr"],
        },
        // The published package ships the built SPA in dist/ui. Resolving it
        // from node_modules keeps `kernel.health()` green without a local build.
        assets: {
            directory: "./node_modules/@raiton/studio/dist/ui",
        },
    },
})

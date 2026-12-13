import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5731,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "dto"],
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
            mode: "bearer",
        },
        capabilities: {
            crud: true,
            dataExplorer: true,
            inspectors: true,
            playground: true,
            agentConsole: false,
            seeds: true,
            pipelines: false,
            debugTools: false,
            observability: false,
            database: false,
            hub: false,
        },
        ui: {
            defaultLocale: "en",
            locales: ["en", "fr"],
        },
        // The published package ships the built SPA in dist/ui. Resolving it
        // from node_modules keeps `kernel.health()` green without a local build.
        assets: {
            directory: "./node_modules/@raiton/studio/dist/ui",
        },
    },
})

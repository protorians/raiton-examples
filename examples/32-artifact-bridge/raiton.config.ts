import {defineConfigSync} from "raiton/core"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5734,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        // Suffix scanning stays authoritative for conventional files.
        types: ["controller", "service", "dto"],
        // Local bridge: non-conventional classes, middleware, hooks and plugins.
        bridge: "./artifacts.bridge.ts",
        // Package bridge: direct dependencies exposing `package.json#raiton.artifacts`.
        packages: true,
        packageAllowlist: ["@raiton/i18n"],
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
    // The bridged @raiton/i18n plugin reads this block.
    i18n: {
        enabled: true,
        defaultLocale: "en",
        supportedLocales: ["en", "fr"],
        fallback: {en: [], fr: ["en"]},
    },
})

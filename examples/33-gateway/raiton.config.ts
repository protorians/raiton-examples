import {defineConfigSync} from "raiton/core"
import {demoGatewayHooks, demoGatewayTransport, demoResolveHost} from "./source/gateway/demo.ts"

export default defineConfigSync({
    rootDir: "./source",
    version: "0.1.0",
    port: 5735,
    hostname: "0.0.0.0",
    prefix: "/api",
    pathname: "/",
    artifacts: {
        types: ["controller", "service", "dto"],
        // Package bridge: `@raiton/gateway` exposes `package.json#raiton.artifacts`,
        // so GatewayPlugin and its controllers are mounted without app.register.
        packages: true,
        packageAllowlist: ["@raiton/gateway"],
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
    // The bridged @raiton/gateway plugin reads this block plus `hooks`,
    // `transport` and `resolveHost` below.
    gateway: {
        module: {
            capabilities: [
                "foundation",
                "registry",
                "routing",
                "identity",
                "policies",
                "edge",
                "resilience",
                "observability",
            ],
            environment: "default",
            role: "all",
            admin: {
                scope: "gateway:admin",
            },
            tokens: {
                secretEnv: "GATEWAY_TOKEN_SECRET",
            },
            ssrf: {
                allowPrivate: true,
                allowLoopback: false,
                blockMetadata: true,
            },
            observability: {
                logLevel: "silent",
                metrics: true,
                traces: true,
            },
        },
        hooks: demoGatewayHooks,
        transport: demoGatewayTransport,
        resolveHost: demoResolveHost,
    },
})

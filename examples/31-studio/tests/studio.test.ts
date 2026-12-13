import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {Application, ArtifactRegistry, BridgeLoader, compileController, RaitonConfig} from "raiton/core"
import {
    CAPABILITY_DEFINITIONS,
    createStudioKernel,
    enabledCapabilities,
    loadStudioConfig,
    resolveStudioConfig,
    STUDIO_ERRORS,
    StudioCliService,
    StudioError,
    STUDIO_EVENTS,
    StudioPlugin,
    StudioRuntime,
    studioHealth,
    writeStudioConfig,
} from "@raiton/studio"
import type {StudioKernel} from "@raiton/studio"
import {StudioController} from "../source/controllers/studio.controller.ts"
import {studioAuditLog} from "../source/studio/studio-audit.service.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

interface CapturedEvent {
    name: string
    payload: Record<string, any>
    context?: Record<string, any>
}

const projectRoot = path.resolve(import.meta.dir, "..")
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const tempDirectories: string[] = []

function tempDirectory(prefix = "raiton-studio-example-"): string {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirectories.push(directory)
    return directory
}

function assetsDirectory(): string {
    const directory = tempDirectory("raiton-studio-assets-")
    fs.writeFileSync(path.join(directory, "index.html"), "<!doctype html><title>Studio</title>")
    return directory
}

function exampleKernel(events: CapturedEvent[] = [], assets = assetsDirectory()): StudioKernel {
    return createStudioKernel({
        enabled: true,
        basePath: "/studio",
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
    }, {
        assetsDirectory: assets,
        emit: (name, payload, context) => {
            events.push({name, payload, context})
        },
    })
}

function createApp(kernel: StudioKernel): Application {
    StudioRuntime.use(kernel)
    const app = new Application({prefix: "/api"})
    compileController(StudioController, app)
    return app
}

async function request(
    app: Application,
    method: string,
    url: string,
    body?: unknown,
) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

beforeEach(() => {
    studioAuditLog.clear()
})

afterEach(async () => {
    StudioRuntime.reset()
    RaitonConfig.reset()
    ArtifactRegistry.clear()
    await BridgeLoader.reset()
    studioAuditLog.clear()
    for (const directory of tempDirectories.splice(0)) {
        fs.rmSync(directory, {recursive: true, force: true})
    }
})

describe("31 — studio", () => {
    describe("configuration", () => {
        it("resolves the committed example configuration", () => {
            const config = loadStudioConfig(projectRoot)

            expect(config.enabled).toBe(true)
            expect(config.basePath).toBe("/studio")
            expect(config.auth.mode).toBe("bearer")
            expect(config.ui).toEqual({defaultLocale: "en", locales: ["en", "fr"]})
            expect(enabledCapabilities(config)).toEqual([
                "crud",
                "data-explorer",
                "inspectors",
                "playground",
                "seeds",
            ])
        })

        it("normalizes the base path and rejects traversal", () => {
            expect(resolveStudioConfig({basePath: "/admin/studio/"}).basePath).toBe("/admin/studio")

            expect(() => resolveStudioConfig({basePath: "studio"}))
                .toThrow(StudioError)
            expect(() => resolveStudioConfig({basePath: "/admin/../studio"}))
                .toThrow(StudioError)
        })

        it("fails closed when a capability dependency is missing", () => {
            try {
                resolveStudioConfig({capabilities: {crud: false, dataExplorer: true}})
                throw new Error("Expected STUDIO_CAPABILITY_DEPENDENCY")
            } catch (error) {
                expect(error).toBeInstanceOf(StudioError)
                expect((error as StudioError).code).toBe(STUDIO_ERRORS.CAPABILITY_DEPENDENCY.code)
                expect((error as StudioError).details).toMatchObject({
                    capability: "data-explorer",
                    missing: "crud",
                })
            }
        })

        it("rejects an unknown capability", () => {
            expect(() => resolveStudioConfig({capabilities: {unknown: true} as any}))
                .toThrow(StudioError)
        })

        it("only enables the capabilities listed in the environment", () => {
            const config = resolveStudioConfig({}, {env: {STUDIO_CAPABILITIES: "crud, inspectors"}})
            expect(enabledCapabilities(config)).toEqual(["crud", "inspectors"])
        })

        it("writes a versionable configuration and reloads it", () => {
            const directory = tempDirectory()
            const config = resolveStudioConfig({basePath: "/admin/studio"})
            const target = writeStudioConfig(directory, config)

            expect(fs.existsSync(target)).toBe(true)
            expect(loadStudioConfig(directory).basePath).toBe("/admin/studio")
            expect(() => writeStudioConfig(directory, config)).toThrow(StudioError)
        })
    })

    describe("kernel", () => {
        it("mounts StudioPlugin and resolves the project studio block", async () => {
            await RaitonConfig.sync(projectRoot)

            const app = new Application({prefix: "/api"})
            app.register(StudioPlugin)

            expect(StudioRuntime.current).not.toBeNull()
            expect(StudioRuntime.current?.config).toMatchObject({
                enabled: true,
                basePath: "/studio",
                auth: {mode: "bearer"},
                ui: {defaultLocale: "en", locales: ["en", "fr"]},
            })
            expect(StudioRuntime.current?.capabilities).toEqual([
                "crud",
                "data-explorer",
                "inspectors",
                "playground",
                "seeds",
            ])

            // The plugin is idempotent: registering it twice keeps one kernel.
            const first = StudioRuntime.current
            app.register(StudioPlugin)
            expect(StudioRuntime.current).toBe(first)
        })

        it("discovers StudioPlugin through package.json#raiton.artifacts", async () => {
            await RaitonConfig.sync(projectRoot, {force: true})
            await BridgeLoader.load({workdir: projectRoot, development: true})

            const app = new Application({prefix: "/api"})
            await BridgeLoader.mountHooks(app)
            await BridgeLoader.mount(app)

            expect(BridgeLoader.state.packages).toContain("@raiton/studio")
            expect(app.plugins.map((plugin) => plugin.name)).toContain("raiton-studio")
        })

        it("reports a healthy kernel with the resolved capabilities", async () => {
            const kernel = exampleKernel()
            const health = await kernel.health()

            expect(health.status).toBe("healthy")
            expect(health.enabled).toBe(true)
            expect(health.basePath).toBe("/studio")
            expect(health.capabilities).toEqual([
                "crud",
                "data-explorer",
                "inspectors",
                "playground",
                "seeds",
            ])
            expect(health.assets.available).toBe(true)
            expect(health.checks.map((check) => check.name)).toEqual([
                "config",
                "auth",
                "assets",
                "capabilities",
                "migrations",
            ])
        })

        it("reports a degraded kernel when the UI assets are missing", async () => {
            const kernel = exampleKernel([], path.join(tempDirectory(), "missing"))
            const health = await kernel.health()

            expect(health.status).toBe("degraded")
            expect(health.assets.available).toBe(false)
            expect(health.checks.find((check) => check.name === "assets")?.status).toBe("warn")
        })

        it("returns an unhealthy report when no kernel is mounted", async () => {
            StudioRuntime.reset()
            const health = await studioHealth()

            expect(health.status).toBe("unhealthy")
            expect(health.enabled).toBe(false)
            expect(health.checks[0]).toMatchObject({name: "kernel", status: "fail"})
            expect(() => StudioRuntime.require()).toThrow(StudioError)
        })

        it("never exposes a secret in the configuration summary", async () => {
            const kernel = exampleKernel()
            const app = createApp(kernel)
            const reply = await request(app, "GET", "/api/studio/config")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.auth).toEqual({mode: "bearer"})
            expect(reply.body.assets.available).toBe(true)
            expect(JSON.stringify(reply.body).toLowerCase()).not.toContain("token")
            expect(JSON.stringify(reply.body).toLowerCase()).not.toContain("secret")
        })
    })

    describe("HTTP surface", () => {
        it("exposes health, links and capabilities", async () => {
            const kernel = exampleKernel()
            const app = createApp(kernel)

            const health = await request(app, "GET", "/api/studio/health")
            expect(health.statusCode).toBe(200)
            expect(health.body.status).toBe("healthy")
            expect(health.body.links).toEqual({
                ui: "/studio",
                health: "/studio/api/health",
            })

            const capabilities = await request(app, "GET", "/api/studio/capabilities")
            expect(capabilities.statusCode).toBe(200)
            expect(capabilities.body.enabled).toEqual([
                "crud",
                "data-explorer",
                "inspectors",
                "playground",
                "seeds",
            ])
            expect(capabilities.body.capabilities).toHaveLength(CAPABILITY_DEFINITIONS.length)

            const crud = capabilities.body.capabilities.find((entry: any) => entry.id === "crud")
            expect(crud).toMatchObject({
                label: "Generated CRUD",
                requires: [],
                implemented: true,
                enabled: true,
            })

            const agentConsole = capabilities.body.capabilities
                .find((entry: any) => entry.id === "agent-console")
            expect(agentConsole).toMatchObject({
                requires: ["playground"],
                implemented: true,
                enabled: false,
            })

            const pipelines = capabilities.body.capabilities
                .find((entry: any) => entry.id === "pipelines")
            expect(pipelines.implemented).toBe(false)
        })

        it("emits StudioAction and records an audit proof", async () => {
            const events: CapturedEvent[] = []
            const kernel = exampleKernel(events)
            const app = createApp(kernel)

            const reply = await request(app, "POST", "/api/studio/actions", {
                action: "orders.replay",
                resource: "order_42",
                capability: "playground",
                actorId: "ada",
                tenantId: "acme",
                correlationId: "corr-1",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.decision).toBe("allowed")
            expect(reply.body.capability).toBe("playground")
            expect(reply.body.audit).toMatchObject({
                action: "orders.replay",
                resource: "order_42",
                capability: "playground",
                decision: "allowed",
                actorId: "ada",
                tenantId: "acme",
                correlationId: "corr-1",
            })
            expect(reply.body.audit.id).toMatch(UUID)
            expect(Number.isNaN(Date.parse(reply.body.audit.occurredAt))).toBe(false)

            expect(events).toHaveLength(1)
            const event = events[0]
            expect(event.name).toBe(STUDIO_EVENTS.ACTION)
            expect(event.payload).toMatchObject({
                action: "orders.replay",
                resource: "order_42",
                capability: "playground",
                decision: "allowed",
                auditId: reply.body.audit.id,
                tenantId: "acme",
                actorId: "ada",
                correlationId: "corr-1",
            })
            expect(event.payload.eventId).toMatch(UUID)

            const listed = await request(app, "GET", "/api/studio/actions?tenantId=acme")
            expect(listed.statusCode).toBe(200)
            expect(listed.body.actions).toEqual([reply.body.audit])

            const otherTenant = await request(app, "GET", "/api/studio/actions?tenantId=globex")
            expect(otherTenant.body.actions).toEqual([])
        })

        it("refuses a disabled capability before emitting anything", async () => {
            const events: CapturedEvent[] = []
            const kernel = exampleKernel(events)
            const app = createApp(kernel)

            const reply = await request(app, "POST", "/api/studio/actions", {
                action: "agents.replay",
                capability: "agent-console",
            })

            expect(reply.statusCode).toBe(403)
            expect(reply.body).toMatchObject({
                error: true,
                code: "STUDIO_CAPABILITY_DISABLED",
                errorCode: "STUDIO_CAPABILITY_DISABLED",
                statusCode: 403,
                message: 'Studio capability "agent-console" is disabled',
            })
            expect(events).toHaveLength(0)
            expect(studioAuditLog.list()).toHaveLength(0)
        })

        it("rejects an unknown capability with a stable code", async () => {
            const app = createApp(exampleKernel())

            const reply = await request(app, "POST", "/api/studio/actions", {
                action: "anything",
                capability: "nope",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("STUDIO_CAPABILITY_UNKNOWN")
        })

        it("rejects a missing, blank or oversized action", async () => {
            const app = createApp(exampleKernel())

            for (const body of [{}, {action: "   "}, {action: "a".repeat(121)}]) {
                const reply = await request(app, "POST", "/api/studio/actions", body)
                expect(reply.statusCode).toBe(422)
                expect(reply.body.errorCode).toBe("STUDIO_ACTION_INVALID")
            }

            const accepted = await request(app, "POST", "/api/studio/actions", {
                action: "a".repeat(120),
            })
            expect(accepted.statusCode).toBe(200)
        })

        it("defaults the action capability to crud", async () => {
            const app = createApp(exampleKernel())
            const reply = await request(app, "POST", "/api/studio/actions", {action: "users.list"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.capability).toBe("crud")
        })

        it("answers 405 on a known path with the allowed verbs", async () => {
            const app = createApp(exampleKernel())

            const reply = await request(app, "POST", "/api/studio/health", {})

            expect(reply.statusCode).toBe(405)
            expect(reply.body).toMatchObject({
                error: true,
                code: "METHOD_NOT_ALLOWED",
                statusCode: 405,
                allowed: ["GET"],
            })
        })
    })

    describe("CLI service", () => {
        it("diagnoses the committed configuration", async () => {
            const cli = new StudioCliService(projectRoot)
            const result = await cli.doctor({})

            expect(result.code).toBe(0)
            expect(result.data).toMatchObject({
                status: "healthy",
                basePath: "/studio",
                assets: {available: true},
            })
        })

        it("lists every capability and its availability", async () => {
            const cli = new StudioCliService(projectRoot)
            const result = await cli.capabilities({})
            const entries = result.data as Array<{
                id: string
                enabled: boolean
                implemented: boolean
            }>

            expect(result.code).toBe(0)
            expect(entries).toHaveLength(CAPABILITY_DEFINITIONS.length)
            expect(entries.find((entry) => entry.id === "crud")).toMatchObject({
                enabled: true,
                implemented: true,
            })
            expect(entries.find((entry) => entry.id === "agent-console")?.enabled).toBe(false)
            expect(entries.find((entry) => entry.id === "pipelines")?.implemented).toBe(false)
        })

        it("supports a dry-run initialization", async () => {
            const directory = tempDirectory()
            const cli = new StudioCliService(directory)
            const result = await cli.init({basePath: "/admin", dryRun: true})

            expect(result.code).toBe(0)
            expect(fs.existsSync(path.join(directory, "raiton-studio.config.json"))).toBe(false)
        })

        it("initializes a configuration file", async () => {
            const directory = tempDirectory()
            const cli = new StudioCliService(directory)
            const result = await cli.init({basePath: "/admin", force: true})

            expect(result.code).toBe(0)
            expect(fs.existsSync(path.join(directory, "raiton-studio.config.json"))).toBe(true)
            expect(loadStudioConfig(directory).basePath).toBe("/admin")
        })

        it("returns exit code 2 and a stable code for an invalid base path", async () => {
            const directory = tempDirectory()
            const cli = new StudioCliService(directory)
            const result = await cli.init({basePath: "admin"})

            expect(result.code).toBe(2)
            expect((result.data as any).code).toBe(STUDIO_ERRORS.CONFIG_INVALID.code)
        })
    })
})

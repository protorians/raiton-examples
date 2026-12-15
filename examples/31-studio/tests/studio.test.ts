import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {Application, ArtifactRegistry, BridgeLoader, compileController, RaitonConfig} from "raiton/core"
import {
    ALL_STUDIO_SCOPES,
    CAPABILITY_DEFINITIONS,
    createStudioFetchHandler,
    createStudioKernel,
    enabledCapabilities,
    loadStudioConfig,
    resolveStudioConfig,
    STUDIO_ERRORS,
    STUDIO_SCOPES,
    StudioCliService,
    StudioError,
    STUDIO_EVENTS,
    StudioPlugin,
    StudioRuntime,
    studioHealth,
    writeStudioConfig,
} from "@raiton/studio"
import type {StudioKernel, StudioPrincipal} from "@raiton/studio"
import {StudioController} from "../source/controllers/studio.controller.ts"
import {studioAuditLog} from "../source/studio/studio-audit.service.ts"
import {createStudioWorkspace, studioDemoTokens} from "../source/studio/workspace.ts"
import {studioRequestFromContext} from "../source/studio/studio-workspace.plugin.ts"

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
const ALL_CAPABILITIES = [
    "crud",
    "data-explorer",
    "inspectors",
    "playground",
    "agent-console",
    "seeds",
    "pipelines",
    "debug-tools",
    "observability",
    "database",
    "hub",
    "architecture",
] as const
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
        auth: {mode: "loopback"},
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
            architecture: true,
        },
    }, {
        assetsDirectory: assets,
        // The example `.env` enables every capability; the tests pin their own
        // configuration so capability gating stays deterministic.
        env: {},
        emit: async (name: string, payload: Record<string, unknown>, context?: Record<string, unknown>) => {
            events.push({name, payload, context})
        },
    } as any)
}

function createApp(kernel: StudioKernel): Application {
    StudioRuntime.use(kernel)
    const app = new Application({prefix: "/api"})
    compileController(StudioController, app)
    return app
}

const DEMO_PRINCIPAL: StudioPrincipal = {
    actorId: "ada",
    tenantId: null,
    scopes: [...ALL_STUDIO_SCOPES],
    displayName: "Ada (test admin)",
}

function studioCaller(kernel: StudioKernel) {
    const handler = createStudioFetchHandler(kernel)
    return async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) => {
        const init: RequestInit = {
            method,
            headers: {
                host: "localhost:5731",
                ...(body === undefined ? {} : {"content-type": "application/json"}),
                ...headers,
            },
        }
        if (body !== undefined) init.body = JSON.stringify(body)
        return handler(new Request(`http://localhost:5731${kernel.config.basePath}${route}`, init))
    }
}

async function json(response: Response): Promise<any> {
    return response.json()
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
            expect(config.auth.mode).toBe("loopback")
            expect(config.ui).toEqual({defaultLocale: "en", locales: ["en", "zh-CN", "hi", "es", "fr"]})
            expect(enabledCapabilities(config)).toEqual([...ALL_CAPABILITIES])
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
                resolveStudioConfig({capabilities: {crud: false, dataExplorer: true}}, {env: {}})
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
                auth: {mode: "loopback"},
                ui: {defaultLocale: "en", locales: ["en", "zh-CN", "hi", "es", "fr"]},
            })
            expect(StudioRuntime.current?.capabilities).toEqual([...ALL_CAPABILITIES])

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
                "architecture",
            ])
            expect(health.assets.available).toBe(true)
            expect(health.checks.map((check) => check.name)).toEqual([
                "config",
                "auth",
                "assets",
                "capabilities",
                "migrations",
                "compatibility",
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
            expect(reply.body.auth).toEqual({mode: "loopback"})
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
                "architecture",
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
            expect(pipelines.implemented).toBe(true)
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
            expect(entries.find((entry) => entry.id === "agent-console")?.enabled).toBe(true)
            expect(entries.find((entry) => entry.id === "pipelines")?.implemented).toBe(true)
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

    describe("workspace dataset", () => {
        const fixedNow = Date.parse("2026-12-15T12:00:00.000Z")

        async function workspace(): Promise<StudioKernel> {
            RaitonConfig.reset()
            return createStudioWorkspace({workdir: projectRoot, now: () => fixedNow})
        }

        it("preloads data for every capability", async () => {
            const kernel = await workspace()

            const resources = kernel.services.manifest.build(DEMO_PRINCIPAL).resources
            expect(resources.map((resource) => resource.id)).toEqual([
                "commerce.orders",
                "commerce.customers",
                "commerce.products",
                "billing.invoices",
                "support.tickets",
                "iam.users",
                "observability.audit_logs",
            ])

            const orders = await kernel.services.crud.list(
                "commerce",
                "orders",
                {limit: 5, sort: "total:desc"},
                DEMO_PRINCIPAL,
            )
            expect(orders.total).toBe(72)
            expect(orders.items).toHaveLength(5)
            expect(Number(orders.items[0]!.total)).toBeGreaterThanOrEqual(Number(orders.items[4]!.total))

            const filtered = await kernel.services.crud.list(
                "commerce",
                "orders",
                {limit: 10, filter: JSON.stringify([{field: "status", operator: "eq", value: "paid"}])},
                DEMO_PRINCIPAL,
            )
            expect(filtered.total).toBe(12)

            const views = await kernel.services.savedViews.list({}, DEMO_PRINCIPAL)
            expect(views.length).toBeGreaterThanOrEqual(4)

            const playground = await kernel.services.playground.history(DEMO_PRINCIPAL)
            expect(playground.length).toBeGreaterThanOrEqual(10)
            expect(new Set(playground.map((run) => run.kind))).toEqual(
                new Set(["command", "query", "route", "mcp"]),
            )

            const queues = await kernel.services.inspectors.queues(DEMO_PRINCIPAL)
            expect(queues.map((queue) => queue.name)).toEqual([
                "orders",
                "emails",
                "payments",
                "webhooks",
                "search-index",
                "reports",
            ])
            const jobs = await kernel.services.inspectors.jobs("orders", {limit: 10}, DEMO_PRINCIPAL)
            expect(jobs.total).toBeGreaterThan(0)
            expect((await kernel.services.inspectors.events(DEMO_PRINCIPAL)).length).toBeGreaterThan(20)
            expect((await kernel.services.inspectors.outbox(DEMO_PRINCIPAL)).length).toBeGreaterThan(0)

            const agents = await kernel.services.inspectors.agentRuns(DEMO_PRINCIPAL)
            expect(agents.total).toBeGreaterThanOrEqual(8)
            expect(agents.items.some((run) => run.status === "awaiting-approval")).toBe(true)

            const traces = await kernel.services.debug.requests({limit: 50}, DEMO_PRINCIPAL)
            expect(traces.length).toBeGreaterThanOrEqual(15)
            expect(traces.some((trace) => trace.status >= 400)).toBe(true)
            expect((await kernel.services.debug.logs(DEMO_PRINCIPAL)).length).toBeGreaterThan(20)

            const windows = await kernel.services.observability.metricsWindows(15, DEMO_PRINCIPAL)
            expect(windows.length).toBeGreaterThan(20)
            const summary = await kernel.services.observability.summary(DEMO_PRINCIPAL)
            expect(summary.observabilityEnabled).toBe(true)
            expect(summary.performance?.routes.length).toBeGreaterThan(5)
            const storage = await kernel.services.observability.storage(DEMO_PRINCIPAL)
            expect(storage.database.length).toBeGreaterThanOrEqual(8)
            expect(storage.queues.length).toBe(6)
            expect(storage.files?.files).toBeGreaterThan(1_000)

            const schema = await kernel.services.database.schema(DEMO_PRINCIPAL)
            expect(schema.orm).toBe("prisma")
            expect(schema.tables.length).toBeGreaterThanOrEqual(8)
            expect(schema.tables.find((table) => table.name === "users")?.maskedColumns)
                .toEqual(expect.arrayContaining(["password_hash", "api_key"]))
            const rows = await kernel.services.database.rows(
                "orders",
                {limit: 5, sort: "total_cents:desc"},
                DEMO_PRINCIPAL,
            )
            expect(rows.total).toBe(72)
            expect(rows.items).toHaveLength(5)

            const masked = await kernel.services.database.rows("users", {limit: 1}, DEMO_PRINCIPAL)
            expect(masked.items[0]!.password_hash).toBe("[MASKED]")
            expect(masked.items[0]!.api_key).toBe("[MASKED]")

            expect(kernel.services.seeds.list(DEMO_PRINCIPAL).map((pack) => pack.id)).toEqual([
                "commerce-demo",
                "support-demo",
                "analytics-demo",
                "production-baseline",
            ])

            const routes = kernel.services.pipelines.routes(DEMO_PRINCIPAL)
            expect(routes.length).toBeGreaterThanOrEqual(8)
            const graph = kernel.services.pipelines.graph(DEMO_PRINCIPAL)
            expect(graph.nodes.length).toBeGreaterThan(20)
            expect(graph.stats?.byType.event).toBeGreaterThan(0)
            expect(graph.stats?.byType.job).toBeGreaterThan(0)

            const architecture = await kernel.services.architecture.summary(DEMO_PRINCIPAL)
            expect(architecture.stats.nodes).toBeGreaterThan(20)
            expect(architecture.stats.filesScanned).toBeGreaterThan(0)

            const hub = await kernel.services.hubHealth.summary(true)
            expect(hub).toHaveLength(4)
            expect(hub.find((project) => project.id === "acme-production")?.health).toBe("ok")
            expect(hub.find((project) => project.id === "globex-staging")?.health).toBe("degraded")
            expect(hub.find((project) => project.id === "initech-sandbox")?.reachable).toBe(false)

            const health = await kernel.health()
            expect(health.status).toBe("healthy")
            expect(health.capabilities).toEqual([...ALL_CAPABILITIES])
        })

        it("forwards a host request context to the Studio fetch handler", async () => {
            const request = studioRequestFromContext({
                req: {
                    method: "POST",
                    url: "http://localhost:5731/studio/api/mcp/call",
                    headers: new Headers({
                        host: "localhost:5731",
                        "content-type": "application/json",
                        "content-length": "999",
                    }),
                    body: {name: "studio.resources", input: {module: "commerce"}},
                },
            })

            expect(request.method).toBe("POST")
            expect(request.headers.get("host")).toBe("localhost:5731")
            expect(request.headers.get("content-length")).toBeNull()
            expect(await request.json()).toEqual({
                name: "studio.resources",
                input: {module: "commerce"},
            })
        })

        it("serves the SPA and every REST surface through the Studio fetch handler", async () => {
            const kernel = await workspace()
            const call = studioCaller(kernel)
            const ui = await call("GET", "")
            expect(ui.status).toBe(200)
            expect(ui.headers.get("content-type")).toContain("text/html")
            expect(await ui.text()).toContain('<base href="/studio/">')

            const assets = await call("GET", "/assets/does-not-exist.js")
            expect(assets.status).toBe(200)
            expect(assets.headers.get("content-type")).toContain("text/html")

            const session = await json(await call("GET", "/api/session"))
            expect(session.actorId).toBe("loopback")
            expect(session.capabilities).toEqual([...ALL_CAPABILITIES])

            const resources = await json(await call("GET", "/api/resources"))
            expect(resources).toHaveLength(7)

            const page = await json(await call("GET", "/api/resources/commerce/orders/items?limit=3&sort=total:desc"))
            expect(page.total).toBe(72)
            expect(page.items).toHaveLength(3)

            const views = await json(await call("GET", "/api/saved-views"))
            expect(views.length).toBeGreaterThanOrEqual(4)

            const queues = await json(await call("GET", "/api/inspectors/queues"))
            expect(queues).toHaveLength(6)

            const jobs = await json(await call("GET", "/api/inspectors/queues/orders/jobs?limit=5"))
            expect(jobs.items.length).toBeGreaterThan(0)

            const agents = await json(await call("GET", "/api/agents/runs"))
            expect(agents.total).toBeGreaterThanOrEqual(8)

            const graph = await json(await call("GET", "/api/pipelines/graph"))
            expect(graph.nodes.length).toBeGreaterThan(20)

            const traces = await json(await call("GET", "/api/debug/requests?limit=10"))
            expect(traces.length).toBe(10)

            const observation = await json(await call("GET", "/api/observability/summary"))
            expect(observation.observabilityEnabled).toBe(true)

            const schema = await json(await call("GET", "/api/database/schema"))
            expect(schema.tables.length).toBeGreaterThanOrEqual(8)

            const seeds = await json(await call("GET", "/api/seeds"))
            expect(seeds.map((pack: any) => pack.id)).toContain("commerce-demo")

            const hub = await json(await call("GET", "/api/hub/projects"))
            expect(hub.projects).toHaveLength(4)

            const architecture = await json(await call("GET", "/api/architecture/summary"))
            expect(architecture.stats.nodes).toBeGreaterThan(20)

            const tools = await json(await call("GET", "/api/mcp/tools"))
            expect(tools.tools.map((tool: any) => tool.name)).toContain("studio.query")

            const graphql = await json(
                await call("POST", "/api/graphql", {query: "{ resources }"}),
            )
            expect(graphql.data.resources).toHaveLength(7)
        })

        it("executes playground, database writes, seeds, replays and MCP calls", async () => {
            const kernel = await workspace()
            const call = studioCaller(kernel)

            const playground = await json(
                await call("POST", "/api/playground/run", {
                    kind: "query",
                    target: "commerce.orders.list",
                    input: {limit: 2},
                }),
            )
            expect(playground.run.status).toBe("success")
            expect(playground.output.items).toHaveLength(2)

            const write = await json(
                await call("POST", "/api/database/query", {
                    sql: "UPDATE orders SET status = 'refunded' WHERE id = 'order_0001'",
                    confirmation: true,
                }),
            )
            expect(write.mode).toBe("write")
            expect(write.rows[0].status).toBe("refunded")

            const unsafe = await call("POST", "/api/database/query", {
                sql: "UPDATE orders SET status = 'paid'",
            })
            expect(unsafe.status).toBe(422)

            const seed = await json(
                await call("POST", "/api/seeds/commerce-demo/apply", {dryRun: true}),
            )
            expect(seed).toMatchObject({inserted: 0, dryRun: true})

            const replay = await json(
                await call("POST", "/api/inspectors/jobs/job-0005/replay", {force: true}),
            )
            expect(replay.status).toBe("waiting")

            const approval = await json(
                await call("POST", "/api/agents/runs/agent-run-0004/approve", {approved: true}),
            )
            expect(approval.status).toBe("completed")

            const debugReplay = await json(
                await call("POST", "/api/debug/replay/trace-00001", {force: true}),
            )
            expect(debugReplay.requestId).not.toBe("trace-00001")

            const mcp = await json(
                await call("POST", "/api/mcp/call", {
                    name: "studio.query",
                    input: {module: "commerce", resource: "orders", limit: 2},
                }),
            )
            expect(mcp.content[0].json.items).toHaveLength(2)
        })

        it("enforces auth scope and tenant isolation for demo actors", async () => {
            const kernel = await workspace()
            const call = studioCaller(kernel)
            const tokens = studioDemoTokens()

            const acme = {authorization: `Bearer ${tokens.acme}`}
            const acmeSession = await json(await call("GET", "/api/session", undefined, acme))
            expect(acmeSession.tenantId).toBe("acme")
            expect(acmeSession.scopes).not.toContain(STUDIO_SCOPES.admin)

            const acmeOrders = await json(await call("GET", "/api/resources/commerce/orders/items?limit=100", undefined, acme))
            expect(acmeOrders.total).toBe(24)
            expect(acmeOrders.items.every((row: any) => row.tenantId === "acme")).toBe(true)

            const acmeWrite = await call("POST", "/api/database/query", {
                sql: "UPDATE orders SET status = 'paid' WHERE id = 'order_0001'",
                confirmation: true,
            }, acme)
            expect(acmeWrite.status).toBe(403)
            expect((await json(acmeWrite)).code).toBe(STUDIO_ERRORS.DATABASE_WRITE_FORBIDDEN.code)

            const globex = {authorization: `Bearer ${tokens.globex}`}
            const globexPlayground = await call("POST", "/api/playground/run", {
                kind: "query",
                target: "commerce.orders.list",
            }, globex)
            expect(globexPlayground.status).toBe(403)

            const anonymous = await call("GET", "/api/resources", undefined, {host: "example.com"})
            expect(anonymous.status).toBe(401)
        })
    })
})

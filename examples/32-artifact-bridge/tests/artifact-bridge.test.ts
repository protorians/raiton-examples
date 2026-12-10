import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import path from "node:path"
import {Application, ArtifactRegistry, BridgeLoader, compileController, Raiton, RaitonConfig} from "raiton/core"
import {bridgeTrail} from "../source/bridge/trail.ts"
import {BridgeController} from "../source/controllers/bridge.controller.ts"

const projectRoot = path.resolve(import.meta.dir, "..")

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

async function boot() {
    await RaitonConfig.sync(projectRoot, {force: true})
    const state = await BridgeLoader.load({workdir: projectRoot, development: true})

    const app = new Application({prefix: "/api"})
    // The router resolves artifact hooks from the active thread application.
    ;(Raiton as any).thread = {application: app}
    // Same order as the runtime: artifact hooks first, then scanned
    // controllers, then every remaining bridge artifact.
    await BridgeLoader.mountHooks(app)
    compileController(BridgeController, app)
    await BridgeLoader.mount(app)

    return {app, state}
}

async function request(app: Application, method: string, url: string) {
    const reply = new MockReply()
    await app.handle({method, url, headers: new Headers()}, reply as any)
    return reply
}

beforeEach(() => {
    bridgeTrail.clear()
})

afterEach(async () => {
    await BridgeLoader.reset()
    ArtifactRegistry.clear()
    RaitonConfig.reset()
    Raiton.resetThread()
    bridgeTrail.clear()
})

describe("32 — artifact bridge", () => {
    it("charge le bridge local et découvre le Bolt @raiton/i18n via son package.json", async () => {
        const {state} = await boot()

        expect(state.loaded).toBe(true)
        expect(state.sourceFile).toBe(path.join(projectRoot, "source/artifacts.bridge.ts"))
        expect(state.packages).toEqual(["@raiton/i18n"])
        expect(state.unresolved).toEqual([])
        expect(state.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([])

        const names = state.artifacts.map((artifact) => artifact.name)
        expect(names).toEqual(expect.arrayContaining([
            "ReportController",
            "request-stamp",
            "bridge-request-start",
            "bridge-response-audit",
            "report-audit",
            "local-audit",
        ]))

        const report = state.artifacts.find((artifact) => artifact.name === "ReportController")
        expect(report?.origin).toBe("bridge")
        expect(report?.kind).toBe("controller")

        const fromPackage = state.artifacts.filter((artifact) => artifact.origin === "package")
        expect(fromPackage.length).toBeGreaterThan(0)
        expect(fromPackage.every((artifact) => artifact.package === "@raiton/i18n")).toBe(true)
    })

    it("enregistre le plugin du Bolt @raiton/i18n découvert par package.json", async () => {
        const {app, state} = await boot()

        const packagePlugin = state.artifacts.find((artifact) =>
            artifact.kind === "plugin" && artifact.package === "@raiton/i18n",
        )
        expect(packagePlugin).toBeDefined()
        expect(app.plugins.map((plugin) => plugin.name)).toContain("raiton-i18n")
    })

    it("monte un contrôleur hors convention et ses hooks d'artefact", async () => {
        const {app} = await boot()
        const reply = await request(app, "GET", "/api/reports/summary")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toMatchObject({
            source: "source/legacy/report.handlers.ts",
            discoveredBy: "source/artifacts.bridge.ts",
        })
        expect(reply.body.items).toHaveLength(2)

        // The global middleware descriptor stamps every response.
        expect(reply.headers.get("x-artifact-bridge")).toBe("local")
        expect(reply.headers.get("x-artifact-bridge-request")).toBeString()

        // The artifact hook observes only the bridge-mounted controller.
        const phases = bridgeTrail.phases()
        expect(phases.indexOf("artifact-hook:before:summary")).toBeGreaterThanOrEqual(0)
        expect(phases.indexOf("handler:reports:summary")).toBeGreaterThan(
            phases.indexOf("artifact-hook:before:summary"),
        )
        expect(phases.indexOf("artifact-hook:after:summary")).toBeGreaterThan(
            phases.indexOf("handler:reports:summary"),
        )

        // Lifecycle hooks cover the whole request.
        expect(phases[0]).toBe("lifecycle:onRequest")
        expect(phases).toContain("lifecycle:onResponse")
    })

    it("monte le plugin et les hooks de cycle de vie décrits par le bridge", async () => {
        const {app} = await boot()
        const reply = await request(app, "GET", "/api/bridge/plugin-audit")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({
            plugin: "local-audit",
            mountedBy: "source/artifacts.bridge.ts",
        })
        expect(bridgeTrail.phases()).toContain("plugin:onResponse")
        expect(bridgeTrail.phases()).toContain("lifecycle:onResponse")
    })

    it("expose un inventaire bridge/package sans chemin absolu", async () => {
        const {app} = await boot()
        const reply = await request(app, "GET", "/api/bridge/inventory")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.loaded).toBe(true)
        expect(reply.body.file).toBe("source/artifacts.bridge.ts")
        expect(reply.body.packages).toEqual(["@raiton/i18n"])
        expect(reply.body.counts.bridge).toBeGreaterThanOrEqual(6)
        expect(reply.body.counts.package).toBeGreaterThanOrEqual(1)

        const report = reply.body.artifacts.find((artifact: any) => artifact.name === "ReportController")
        expect(report).toEqual({
            name: "ReportController",
            kind: "controller",
            origin: "bridge",
            package: null,
            module: "source/artifacts.bridge.ts",
        })
        expect(reply.body.unresolved).toEqual([])

        const serialized = JSON.stringify(reply.body)
        expect(serialized).not.toContain(projectRoot)
    })

    it("reste idempotent quand le bridge est monté deux fois", async () => {
        const {app} = await boot()
        await BridgeLoader.mount(app)

        const reply = await request(app, "GET", "/api/reports/summary")

        expect(reply.statusCode).toBe(200)
        expect(bridgeTrail.phases().filter((phase) => phase === "lifecycle:onRequest")).toHaveLength(1)
    })
})

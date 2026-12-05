import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    createModuleHarness,
    defineModule,
    ModuleManager,
    moduleFromConstruct,
} from "raiton/framework"
import type {ModuleHarness} from "raiton/framework"
import {AuditModule} from "../source/modules/audit.module.ts"
import {
    analyticsModule,
    MemoryAnalyticsAdapter,
} from "../source/modules/analytics.module.ts"
import {
    MemoryNotificationsAdapter,
    notificationsModule,
} from "../source/modules/notifications.module.ts"
import {ModulesController} from "../source/controllers/modules.controller.ts"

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

async function request(app: Application, url: string, method = "GET", body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

const harnesses: ModuleHarness[] = []

function harness(): ModuleHarness {
    const created = createModuleHarness()
    harnesses.push(created)
    return created
}

afterEach(async () => {
    while (harnesses.length) await harnesses.pop()!.close()
    await ModuleManager.current.stopAll().catch(() => undefined)
    ModuleManager.reset()
})

describe("26 — modules (framework)", () => {
    it("installe un module fonctionnel, son adaptateur et ses services", async () => {
        const modules = harness()
        const result = await modules.manager.install(notificationsModule)

        expect(result.installed).toBe(true)
        expect(result.capabilities).toEqual(["email"])
        expect(modules.services.has("notifications")).toBe(true)
        expect(modules.services.has("notifications:adapter")).toBe(true)

        const adapter = modules.services.get<MemoryNotificationsAdapter>("notifications:service")!
        expect(adapter).toBeInstanceOf(MemoryNotificationsAdapter)
        expect(adapter.send("email", "ada@example.com", "Bienvenue").channel).toBe("email")

        expect(await modules.manager.health()).toEqual({
            notifications: {
                status: "ok",
                details: {from: "noreply@example.com", sent: 1},
            },
        })
    })

    it("résout les capacités et leurs prérequis", async () => {
        const selected = harness()
        const result = await selected.manager.install(notificationsModule, {
            capabilities: ["sms"],
        })

        expect(result.capabilities.sort()).toEqual(["email", "sms"])

        const invalid = harness()
        await expect(
            invalid.manager.install(notificationsModule, {
                capabilities: {email: false, sms: true},
            }),
        ).rejects.toMatchObject({code: "MODULE_CAPABILITY_MISSING"})
    })

    it("résout un prérequis déclaré et refuse une capacité inconnue", async () => {
        const selected = harness()
        const result = await selected.manager.install(analyticsModule, {
            capabilities: ["experiments"],
        })
        expect(result.capabilities.sort()).toEqual(["events", "experiments"])

        const invalid = harness()
        await expect(
            invalid.manager.install(analyticsModule, {
                capabilities: ["experiments", "nope"],
            }),
        ).rejects.toMatchObject({code: "MODULE_CAPABILITY_MISSING"})
    })

    it("distingue les états de santé ok, dégradé et arrêté", async () => {
        const degraded = harness()
        await degraded.manager.install(analyticsModule)

        expect(await degraded.manager.health()).toEqual({
            analytics: {
                status: "degraded",
                message: "No analytics endpoint configured",
                details: {endpoint: null},
            },
        })

        const healthy = harness()
        await healthy.manager.install(analyticsModule, {
            options: {endpoint: "https://analytics.example.com/collect"},
        })

        expect((await healthy.manager.health()).analytics).toEqual({
            status: "ok",
            details: {endpoint: "https://analytics.example.com/collect"},
        })

        const adapter = healthy.services.get<MemoryAnalyticsAdapter>("analytics:service")!
        expect(adapter.describe()).toEqual({endpoint: "https://analytics.example.com/collect"})
    })

    it("ordonne les modules selon leurs dépendances", async () => {
        const billing = defineModule({
            name: "billing",
            requires: ["notifications"],
            setup: () => undefined,
        })

        const modules = harness()
        const results = await modules.manager.installAll([billing, notificationsModule])

        expect(results.map((result) => result.name)).toEqual(["notifications", "billing"])
        expect(modules.manager.get("billing")?.status).toBe("installed")
    })

    it("prend en charge les modules de classe et leur cycle de vie", async () => {
        const modules = harness()
        const result = await modules.manager.install(moduleFromConstruct(AuditModule))
        const audit = Application.container.get<AuditModule>("audit")!

        expect(result.capabilities).toEqual(["trail"])
        expect(audit).toBeInstanceOf(AuditModule)

        audit.record("account.created")
        expect(await modules.manager.health()).toEqual({
            audit: {status: "ok", details: {entries: 1}},
        })

        await modules.manager.stop("audit")
        expect(modules.manager.get("audit")?.status).toBe("stopped")
        expect(audit.trail).toHaveLength(0)
    })

    it("ignore un module désactivé sans enregistrer d'état", async () => {
        const modules = harness()
        const result = await modules.manager.install(notificationsModule, {enabled: false})

        expect(result).toEqual({
            name: "notifications",
            installed: false,
            skipped: "disabled",
            capabilities: [],
        })
        expect(modules.manager.get("notifications")).toBeUndefined()
        expect(modules.manager.list()).toEqual([])
        expect(modules.services.has("notifications")).toBe(false)
    })

    it("ne réinstalle pas un module déjà installé", async () => {
        const modules = harness()
        const first = await modules.manager.install(notificationsModule)
        const adapter = modules.services.get<MemoryNotificationsAdapter>("notifications:adapter")!
        adapter.send("email", "ada@example.com", "Bienvenue")

        const second = await modules.manager.install(notificationsModule)

        expect(first.installed).toBe(true)
        expect(second).toEqual({
            name: "notifications",
            installed: false,
            skipped: "already-installed",
            capabilities: ["email"],
        })
        // `setup()` n'a pas été rejoué : l'adaptateur garde son état.
        expect(adapter.sent).toHaveLength(1)
        expect(modules.services.get("notifications:adapter")).toBe(adapter)
    })

    it("échoue quand une dépendance obligatoire manque", async () => {
        const invoices = defineModule({
            name: "invoices",
            requires: ["billing"],
            setup: () => undefined,
        })

        const modules = harness()
        await expect(modules.manager.install(invoices))
            .rejects.toMatchObject({code: "MODULE_DEPENDENCY_MISSING"})

        expect(modules.manager.get("invoices")?.status).toBe("failed")
        expect(modules.manager.get("invoices")?.error)
            .toBe('Module "invoices" requires installed module "billing"')
        expect(modules.services.has("invoices")).toBe(false)
        // Un module en échec est signalé `down`, pas `degraded`.
        expect((await modules.manager.health()).invoices).toEqual({
            status: "down",
            message: 'Module "invoices" requires installed module "billing"',
        })
    })

    it("tolère une dépendance optionnelle absente", async () => {
        const telemetry = defineModule({
            name: "telemetry",
            optionalRequires: ["metrics"],
            setup: () => undefined,
        })

        const modules = harness()
        const result = await modules.manager.install(telemetry)

        expect(result.installed).toBe(true)
        expect(modules.manager.get("telemetry")?.status).toBe("installed")
        expect((await modules.manager.health()).telemetry).toEqual({status: "ok"})
    })

    it("encapsule un échec de setup dans MODULE_INSTALL_FAILED", async () => {
        const broken = defineModule({
            name: "broken",
            setup: () => {
                throw new Error("collector unreachable")
            },
        })

        const modules = harness()
        await expect(modules.manager.install(broken))
            .rejects.toMatchObject({code: "MODULE_INSTALL_FAILED"})

        const state = modules.manager.get("broken")!
        expect(state.status).toBe("failed")
        expect(state.error).toBe("collector unreachable")
        expect((await modules.manager.health()).broken).toEqual({
            status: "down",
            message: "collector unreachable",
        })
    })

    it("refuse un cycle de dépendances à l'ordonnancement", async () => {
        const left = defineModule({name: "left", requires: ["right"], setup: () => undefined})
        const right = defineModule({name: "right", requires: ["left"], setup: () => undefined})

        const modules = harness()
        await expect(modules.manager.installAll([left, right]))
            .rejects.toMatchObject({code: "MODULE_DEPENDENCY_MISSING"})
        expect(modules.manager.list()).toEqual([])
    })

    it("retire les services du locator à l'arrêt et libère l'adaptateur", async () => {
        const modules = harness()
        await modules.manager.install(notificationsModule)
        const adapter = modules.services.get<MemoryNotificationsAdapter>("notifications:adapter")!
        adapter.send("email", "ada@example.com", "Bienvenue")

        await modules.manager.stop("notifications")

        expect(modules.services.has("notifications")).toBe(false)
        expect(modules.services.has("notifications:adapter")).toBe(false)
        expect(adapter.sent).toHaveLength(0)
        expect((await modules.manager.health()).notifications).toEqual({
            status: "degraded",
            message: "Module is stopped",
        })
    })

    it("envoie une notification via le service du module", async () => {
        const manager = ModuleManager.current
        await manager.install(notificationsModule, {
            capabilities: ["email", "sms"],
            options: {from: "support@example.com"},
        })

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        const sent = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "email",
            to: "  ada@example.com  ",
            message: "  Bienvenue  ",
        })

        expect(sent.statusCode).toBe(200)
        expect(sent.body.sent).toBe(1)
        expect(sent.body.notification).toMatchObject({
            channel: "email",
            to: "ada@example.com",
            message: "Bienvenue",
        })
        expect(sent.body.notification.at).toBeString()

        const health = await request(app, "/api/modules/health")
        expect(health.body.modules.notifications).toEqual({
            status: "ok",
            details: {from: "support@example.com", sent: 1},
        })
    })

    it("refuse un canal dont la capacité est désactivée", async () => {
        await ModuleManager.current.install(notificationsModule, {capabilities: ["email"]})

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        const capabilities = await request(app, "/api/modules/notifications/capabilities")
        expect(capabilities.body.enabled).toEqual(["email"])
        expect(
            capabilities.body.declared.find((capability: any) => capability.name === "sms"),
        ).toMatchObject({enabled: false, requires: ["email"]})

        const refused = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "sms",
            to: "ada@example.com",
            message: "Bienvenue",
        })

        expect(refused.statusCode).toBe(409)
        expect(refused.body.errorCode).toBe("MODULE_CAPABILITY_MISSING")
        expect(refused.body.message).toBe('Capability "sms" is disabled on module "notifications"')
    })

    it("rejette une notification invalide en 422", async () => {
        await ModuleManager.current.install(notificationsModule, {capabilities: ["email", "sms"]})

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        const wrongChannel = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "push",
            to: "ada@example.com",
            message: "Bienvenue",
        })
        expect(wrongChannel.statusCode).toBe(422)
        expect(wrongChannel.body.errorCode).toBe("INVALID_NOTIFICATION")

        const blankMessage = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "email",
            to: "ada@example.com",
            message: "   ",
        })
        expect(blankMessage.statusCode).toBe(422)
        expect(blankMessage.body.errorCode).toBe("INVALID_NOTIFICATION")

        const missingTo = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "email",
            message: "Bienvenue",
        })
        expect(missingTo.statusCode).toBe(422)
        expect(missingTo.body.errorCode).toBe("INVALID_NOTIFICATION")
    })

    it("refuse d'appeler un service de module inconnu ou arrêté", async () => {
        await ModuleManager.current.install(notificationsModule)

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        // La route de service est statique : un autre nom tombe dans le 404
        // générique du routeur, pas dans `MODULE_NOT_FOUND`.
        const unknown = await request(app, "/api/modules/unknown/send", "POST", {
            channel: "email",
            to: "ada@example.com",
            message: "Bienvenue",
        })
        expect(unknown.statusCode).toBe(404)
        expect(unknown.body.code).toBe("NOT_FOUND")

        await ModuleManager.current.stop("notifications")

        const stopped = await request(app, "/api/modules/notifications/send", "POST", {
            channel: "email",
            to: "ada@example.com",
            message: "Bienvenue",
        })
        expect(stopped.statusCode).toBe(409)
        expect(stopped.body.errorCode).toBe("MODULE_NOT_INSTALLED")
    })

    it("journalise une entrée d'audit via le token audit:service", async () => {
        await ModuleManager.current.install(moduleFromConstruct(AuditModule))

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        const first = await request(app, "/api/modules/audit/record", "POST", {
            action: "  account.created  ",
        })
        expect(first.statusCode).toBe(200)
        expect(first.body).toEqual({recorded: "account.created", entries: 1})

        const second = await request(app, "/api/modules/audit/record", "POST", {
            action: "account.deleted",
        })
        expect(second.body).toEqual({recorded: "account.deleted", entries: 2})

        const health = await request(app, "/api/modules/health")
        expect(health.body.modules.audit).toEqual({status: "ok", details: {entries: 2}})

        const blank = await request(app, "/api/modules/audit/record", "POST", {action: "  "})
        expect(blank.statusCode).toBe(422)
        expect(blank.body.errorCode).toBe("INVALID_AUDIT_ENTRY")

        await ModuleManager.current.stop("audit")
        const stopped = await request(app, "/api/modules/audit/record", "POST", {
            action: "account.archived",
        })
        expect(stopped.statusCode).toBe(409)
        expect(stopped.body.errorCode).toBe("MODULE_NOT_INSTALLED")
    })

    it("expose l'état et la santé des modules par HTTP", async () => {
        const manager = ModuleManager.current
        await manager.install(notificationsModule, {capabilities: ["email", "sms"]})
        await manager.install(moduleFromConstruct(AuditModule))

        const app = new Application({prefix: "/api"})
        compileController(ModulesController, app)

        const list = await request(app, "/api/modules")
        expect(list.statusCode).toBe(200)
        expect(list.body.modules.map((module: any) => module.name).sort()).toEqual([
            "audit",
            "notifications",
        ])
        expect(list.body.modules.find((module: any) => module.name === "notifications").capabilities.sort())
            .toEqual(["email", "sms"])

        const health = await request(app, "/api/modules/health")
        expect(health.statusCode).toBe(200)
        expect(health.body.modules.notifications.status).toBe("ok")
        expect(health.body.modules.audit.status).toBe("ok")

        const detail = await request(app, "/api/modules/notifications")
        expect(detail.statusCode).toBe(200)
        expect(detail.body.adapter).toBe("memory")

        const missing = await request(app, "/api/modules/unknown")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("MODULE_NOT_FOUND")

        const capabilities = await request(app, "/api/modules/notifications/capabilities")
        expect(capabilities.statusCode).toBe(200)
        expect(capabilities.body.enabled.sort()).toEqual(["email", "sms"])
        expect(
            capabilities.body.declared.find((capability: any) => capability.name === "sms").requires,
        ).toEqual(["email"])
        expect(
            capabilities.body.declared.find((capability: any) => capability.name === "sms").enabled,
        ).toBe(true)

        const capabilitiesMissing = await request(app, "/api/modules/unknown/capabilities")
        expect(capabilitiesMissing.statusCode).toBe(404)
        expect(capabilitiesMissing.body.errorCode).toBe("MODULE_NOT_FOUND")

        const stopped = await request(app, "/api/modules/audit/stop", "POST")
        expect(stopped.statusCode).toBe(200)
        expect(stopped.body.status).toBe("stopped")
        expect(ModuleManager.current.get("audit")?.status).toBe("stopped")

        // `stop()` is not idempotent: the second call is a conflict, not a 404.
        const stopAgain = await request(app, "/api/modules/audit/stop", "POST")
        expect(stopAgain.statusCode).toBe(409)
        expect(stopAgain.body.errorCode).toBe("MODULE_NOT_INSTALLED")

        const stopMissing = await request(app, "/api/modules/unknown/stop", "POST")
        expect(stopMissing.statusCode).toBe(404)
        expect(stopMissing.body.errorCode).toBe("MODULE_NOT_FOUND")
    })
})

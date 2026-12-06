import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController, Raiton} from "raiton/core"
import {Before, HookFor} from "raiton/framework"
import {HookAuditService} from "../source/audit/hook-audit.service.ts"
import {WelcomeController} from "../source/controllers/welcome.controller.ts"
import {WelcomeHook} from "../source/hooks/welcome.hook.ts"
import {PriorityHook} from "../source/hooks/priority.hook.ts"
import {LifecycleAuditPlugin} from "../source/plugins/lifecycle-audit.plugin.ts"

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

function audit(): HookAuditService {
    return Application.container.get<HookAuditService>("HookAuditService")!
}

async function request(app: Application, url: string, method = "GET") {
    const reply = new MockReply()
    await app.handle({method, url, headers: new Headers()}, reply as any)
    return reply
}

interface CreateAppOptions {
    /** Monte aussi `PriorityHook` (priorités multiples sur la même cible). */
    priorityHook?: boolean
}

function createApp(options: CreateAppOptions = {}) {
    const app = new Application({prefix: "/api"})
    ;(Raiton as any).thread = {application: app}

    app.artifactHooks.mountHookClass(WelcomeHook, {origin: "scan"})
    if (options.priorityHook) {
        app.artifactHooks.mountHookClass(PriorityHook, {origin: "scan"})
    }
    app.artifactHooks.apply()
    app.register(LifecycleAuditPlugin)
    compileController(WelcomeController, app)

    return app
}

/** Cible volontairement non `@Hookable` pour produire un diagnostic stable. */
class PlainService {
    ping() {
        return "pong"
    }
}

@HookFor(PlainService)
class GhostHook {
    @Before("ping")
    onPing(): void {
    }
}

/**
 * Deux `@Before("greet")` dans la même classe : `HookFor` déduplique sur
 * (hook, cible, méthode, phase), donc la dernière déclaration remplace la
 * première au lieu de s'ajouter.
 */
@HookFor(WelcomeController)
class DuplicateBeforeHook {
    @Before("greet", {priority: -50})
    first(): void {
    }

    @Before("greet", {priority: 50})
    second(): void {
    }
}

beforeEach(() => {
    audit().clear()
})

afterEach(() => {
    Raiton.resetThread()
})

describe("30 — hooks", () => {
    it("exécute les hooks d'artefact dans l'ordre Before → Around → handler → After", async () => {
        const app = createApp()
        const reply = await request(app, "/api/welcome/Ada")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({message: "Bonjour Ada"})
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "hook:before",
            "hook:around:start",
            "handler",
            "hook:around:end",
            "hook:after",
            "lifecycle:onResponse",
        ])
        expect(audit().trail[1].detail).toBe("Ada")
        expect(audit().trail.find((entry) => entry.phase === "hook:after")?.detail)
            .toEqual({message: "Bonjour Ada"})
    })

    it("ordonne Before et Around en priorité croissante et After en décroissante", async () => {
        const app = createApp({priorityHook: true})
        await request(app, "/api/welcome/Ada")

        // Before : 10 (WelcomeHook) puis 20 (PriorityHook).
        // Around : -20 est le plus externe, donc démarre en premier et finit en
        // dernier. After : 10 avant -20 (ordre décroissant).
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "hook:before",
            "hook:priority:before:late",
            "hook:priority:around:outer:start",
            "hook:around:start",
            "handler",
            "hook:around:end",
            "hook:priority:around:outer:end",
            "hook:after",
            "hook:priority:after:late",
            "lifecycle:onResponse",
        ])

        // La chaîne compilée expose l'ordre d'exécution, phase par phase.
        const chain = app.artifactHooks.chainFor(WelcomeController, "greet")!
        const name = (definition: {hookName: string; priority: number}) =>
            `${definition.hookName}:${definition.priority}`

        expect(chain.before.map(name)).toEqual(["WelcomeHook:10", "PriorityHook:20"])
        expect(chain.around.map(name)).toEqual(["PriorityHook:-20", "WelcomeHook:10"])
        expect(chain.after.map(name)).toEqual(["WelcomeHook:10", "PriorityHook:-20"])
    })

    it("observe une erreur avec OnError sans l'absorber", async () => {
        const app = createApp({priorityHook: true})
        const reply = await request(app, "/api/welcome/error/boom")

        expect(reply.statusCode).toBe(400)
        expect(reply.body.error).toBe(true)
        expect(reply.body.errorCode).toBe("DEMO_HOOK_FAILURE")
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "hook:before:fail",
            "hook:around:fail:start",
            "handler:fail",
            "hook:around:fail:end",
            "hook:priority:error:early",
            "hook:error",
            "lifecycle:onResponse",
        ])
        // `OnError` montent en priorité croissante : -20 puis 10.
        expect(audit().trail.find((entry) => entry.phase === "hook:error")?.detail)
            .toBe("DEMO_HOOK_FAILURE")
    })

    it("expose les hooks montés dans le manifeste de l'application", () => {
        const app = createApp()
        const entries = app.artifactHooks.manifest().filter((entry) => entry.hook === "WelcomeHook")

        expect(entries.map((entry) => `${entry.method}:${entry.phase}`).sort()).toEqual([
            "fail:around",
            "fail:before",
            "fail:error",
            "greet:after",
            "greet:around",
            "greet:before",
        ])
        expect(app.artifactHooks.diagnosticsList()).toHaveLength(0)
    })

    it("décrit chaque entrée du manifeste avec ses champs exacts", () => {
        const app = createApp({priorityHook: true})
        const entries = app.artifactHooks.manifest()

        expect(entries.find((entry) =>
            entry.hook === "WelcomeHook" && entry.method === "greet" && entry.phase === "before"
        )).toEqual({
            hook: "WelcomeHook",
            target: "WelcomeController",
            method: "greet",
            phase: "before",
            priority: 10,
            exceptionPolicy: "propagate",
            origin: "scan",
        })

        // Priorité de phase explicite, priorité de classe par défaut sinon.
        // Le manifeste trie chaque phase par priorité croissante.
        const greet = entries.filter((entry) => entry.method === "greet")
        const byPhase = (phase: string) => greet
            .filter((entry) => entry.phase === phase)
            .map((entry) => `${entry.hook}:${entry.priority}`)

        expect(byPhase("before")).toEqual(["WelcomeHook:10", "PriorityHook:20"])
        expect(byPhase("around")).toEqual(["PriorityHook:-20", "WelcomeHook:10"])
        expect(byPhase("after")).toEqual(["PriorityHook:-20", "WelcomeHook:10"])
    })

    it("remplace une déclaration dupliquée au lieu de l'ajouter", () => {
        const app = createApp()
        app.artifactHooks.mountHookClass(DuplicateBeforeHook, {origin: "scan"})
        app.artifactHooks.apply()

        const entries = app.artifactHooks.manifest().filter((entry) =>
            entry.hook === "DuplicateBeforeHook"
        )

        // (hook, cible, méthode, phase) est unique : `second` (50) remplace
        // `first` (-50) et conserve sa position d'origine.
        expect(entries).toHaveLength(1)
        expect(entries[0].priority).toBe(50)
        expect(entries[0].phase).toBe("before")
        expect(app.artifactHooks.diagnosticsList()).toHaveLength(0)
    })

    it("ne monte pas les hooks sur une méthode exclue", async () => {
        const app = createApp()
        const reply = await request(app, "/api/welcome/silent/Grace")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({message: "Silencieux Grace"})
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "handler:silent",
            "lifecycle:onResponse",
        ])
        expect(app.artifactHooks.methodsFor(WelcomeController).sort()).toEqual(["fail", "greet"])
        expect(app.artifactHooks.manifest().filter((entry) => entry.method === "silent"))
            .toHaveLength(0)
    })

    it("publie un diagnostic quand la cible n'est pas `@Hookable`", () => {
        const app = createApp()

        const mounted = app.artifactHooks.mountHookClass(GhostHook, {origin: "scan"})
        const diagnostics = app.artifactHooks.diagnosticsList()

        expect(mounted).toBe(false)
        expect(diagnostics).toHaveLength(1)
        expect(diagnostics[0]).toMatchObject({
            code: "HOOK_TARGET_NOT_HOOKABLE",
            severity: "error",
            message: "@HookFor(PlainService) cannot be mounted because PlainService is not decorated with @Hookable()",
            action: "Decorate the target class with @Hookable() or remove the @HookFor() hook.",
            target: "PlainService",
            origin: "scan",
        })
        expect(diagnostics[0].docsUrl).toBe("https://protorians.github.io/raiton.docs/en/docs/6.x/hooks/")
    })

    it("observe une route inconnue avec le hook de cycle de vie, sans hook d'artefact", async () => {
        const app = createApp()
        const reply = await request(app, "/api/nope")

        expect(reply.statusCode).toBe(404)
        expect(reply.body.code).toBe("NOT_FOUND")
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "lifecycle:onResponse",
        ])
        // `context.state.responseStatus` n'est pas alimenté par le routeur pour
        // une route inconnue : le hook de cycle de vie observe encore 200.
        expect(audit().trail[1].detail).toBe(200)
    })

    it("observe un 405 avec le hook de cycle de vie, sans hook d'artefact", async () => {
        const app = createApp({priorityHook: true})
        const reply = await request(app, "/api/welcome/Ada", "POST")

        expect(reply.statusCode).toBe(405)
        expect(reply.body.code).toBe("METHOD_NOT_ALLOWED")
        expect(reply.body.allowed).toEqual(["GET"])
        expect(audit().phases()).toEqual([
            "lifecycle:onRequest",
            "lifecycle:onResponse",
        ])
    })
})

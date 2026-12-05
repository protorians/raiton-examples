import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    installKit,
    KitError,
    KitRegistry,
    kitFromConstruct,
    normalizeKitCapabilities,
    resolveKitCapabilities,
    scaffoldKit,
} from "raiton/framework"
import type {KitDefinition} from "raiton/types"
import {CommerceKit} from "../source/kits/commerce.kit.ts"
import {helpdeskKit} from "../source/kits/index.ts"
import {KitService} from "../source/kits/kit.service.ts"
import {KitsController} from "../source/controllers/kits.controller.ts"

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

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

function createApp(): Application {
    const app = new Application({prefix: "/api"})
    compileController(KitsController, app)
    return app
}

/** Adapte une `Map` au locataire de services attendu par `installKit()`. */
function locator(services: Map<string, unknown>) {
    return {
        get: <T = unknown>(token: string) => services.get(token) as T | undefined,
        set: <T = unknown>(token: string, value: T) => {
            services.set(token, value)
        },
        has: (token: string) => services.has(token),
    }
}

/** Capture un `KitError` pour vérifier son code, son kit et son message. */
function kitError(run: () => unknown): KitError {
    try {
        run()
    } catch (error) {
        if (error instanceof KitError) return error
        throw error
    }
    throw new Error("Expected a KitError to be thrown")
}

const commerce = kitFromConstruct(CommerceKit)

describe("29 — kits", () => {
    describe("déclaration", () => {
        it("déclare un kit de classe avec ressources, conformité et capacités", () => {
            const definition = kitFromConstruct(CommerceKit)

            expect(definition.name).toBe("commerce")
            expect(definition.version).toBe("0.1.0")
            expect(definition.requires).toEqual(["auth", "notify", "storage", "payments"])
            expect(definition.compliance).toEqual(["PCI-DSS"])
            expect(definition.resources?.map((resource) => resource.name)).toEqual([
                "Product",
                "Order",
                "CheckoutWorkflow",
            ])
            expect(definition.resources?.map((resource) => resource.kind)).toEqual([
                "entity",
                "entity",
                "workflow",
            ])
            expect(KitRegistry.has("commerce")).toBe(true)
            expect(KitRegistry.has("helpdesk")).toBe(true)
            expect(helpdeskKit.name).toBe("helpdesk")
        })

        it("trie le registre par nom et ignore une ré-enregistrement", () => {
            expect(KitRegistry.list().map((kit) => kit.name)).toEqual(["commerce", "helpdesk"])
            expect(KitRegistry.get("commerce")?.name).toBe("commerce")
            expect(KitRegistry.get("does-not-exist")).toBeUndefined()
            // Figé par `defineKit()` : la définition ne peut pas être mutée.
            expect(Object.isFrozen(commerce)).toBe(true)
        })
    })

    describe("résolution des capacités", () => {
        it("active les capacités `default: true` quand aucune sélection n'est fournie", async () => {
            const services = new Map<string, unknown>()
            const state = await installKit(commerce, {services: locator(services)})

            expect(state.status).toBe("installed")
            expect(state.capabilities).toEqual(["catalog", "checkout"])
            // `subscriptions` est déclarée `default: false` : exclue.
            expect(state.capabilities).not.toContain("subscriptions")
            expect(services.get("commerce")).toBe(commerce)
        })

        it("respecte une sélection en tableau sans activer les valeurs par défaut", () => {
            expect([...resolveKitCapabilities(commerce, ["subscriptions"])])
                .toEqual(["subscriptions"])
            expect([...resolveKitCapabilities(commerce, ["checkout", "catalog"])])
                .toEqual(["checkout", "catalog"])
            expect([...resolveKitCapabilities(commerce, [])]).toEqual([])
        })

        it("applique une sélection par objet, clé par clé", () => {
            // `default: true` conservé quand la clé est absente.
            expect([...resolveKitCapabilities(commerce, {subscriptions: true})])
                .toEqual(["catalog", "checkout", "subscriptions"])
            expect([...resolveKitCapabilities(commerce, {catalog: false})])
                .toEqual(["checkout"])
            // `requires` est déclaratif : `checkout` n'active pas `catalog`.
            expect([...resolveKitCapabilities(commerce, {catalog: false, checkout: true})])
                .toEqual(["checkout"])
            // Une clé inconnue est ignorée : les valeurs par défaut s'appliquent.
            expect([...resolveKitCapabilities(commerce, {nope: true})])
                .toEqual(["catalog", "checkout"])
        })

        it("rejette une capacité non déclarée avec `KIT_INVALID`", () => {
            const error = kitError(() => resolveKitCapabilities(commerce, ["teleport"]))

            expect(error.code).toBe("KIT_INVALID")
            expect(error.kit).toBe("commerce")
            expect(error.message).toBe('Kit "commerce" does not declare capability "teleport"')
        })

        it("rejette une déclaration de capacité vide ou dupliquée", () => {
            const duplicated = kitError(() => normalizeKitCapabilities([
                {name: "catalog"},
                {name: "catalog"},
            ]))
            const empty = kitError(() => normalizeKitCapabilities([{name: "  "}]))

            expect(duplicated.code).toBe("KIT_INVALID")
            expect(duplicated.message).toBe('Kit capability "catalog" is declared twice')
            expect(empty.message).toBe("A kit capability must have a non-empty name")
        })
    })

    describe("installation", () => {
        it("installe un kit, résout ses capacités et expose ses services", async () => {
            const services = new Map<string, unknown>()
            const state = await installKit(commerce, {
                capabilities: {catalog: true, checkout: true},
                services: locator(services),
            })

            expect(state.status).toBe("installed")
            expect(state.name).toBe("commerce")
            expect(state.definition).toBe(commerce)
            expect(state.capabilities.sort()).toEqual(["catalog", "checkout"])
            expect(services.get("commerce")).toBe(commerce)
            expect(services.get("commerce:catalog")).toEqual({
                resources: ["Product", "Order", "CheckoutWorkflow"],
                capabilities: ["catalog", "checkout"],
            })
        })

        it("retourne un état `failed` quand `setup()` lève, sans publier le service", async () => {
            const broken: KitDefinition = {
                name: "paywall",
                version: "0.0.1",
                capabilities: [{name: "metering", default: true}],
                setup() {
                    throw new Error("marketplace offline")
                },
            }
            const services = new Map<string, unknown>()
            const state = await installKit(broken, {services: locator(services)})

            expect(state.status).toBe("failed")
            expect(state.error).toBe("marketplace offline")
            expect(state.capabilities).toEqual(["metering"])
            // `services.set(kit.name, kit)` n'a lieu qu'après un `setup()` réussi.
            expect(services.has("paywall")).toBe(false)
        })

        it("suit les transitions `registered` → `installed` dans `list()`", async () => {
            // Instance neuve : l'état est local au service, pas au registre.
            const service = new KitService()
            const before = service.list().find((kit) => kit.name === "commerce")!

            expect(before.status).toBe("registered")
            expect(before.installed).toBe(false)

            await service.install("helpdesk", ["sla"])

            const after = service.list().find((kit) => kit.name === "helpdesk")!
            expect(after.status).toBe("installed")
            expect(after.installed).toBe(true)
            expect(service.list().find((kit) => kit.name === "commerce")?.status)
                .toBe("registered")
        })
    })

    describe("scaffold", () => {
        it("génère un scaffold éditable", () => {
            const scaffold = scaffoldKit(kitFromConstruct(CommerceKit))

            expect(scaffold.kit).toBe("commerce")
            expect(scaffold.files.map((file) => file.path)).toEqual([
                "source/commerce/commerce.kit.ts",
                "source/commerce/README.md",
                "source/commerce/resources/.gitkeep",
            ])
            expect(scaffold.files[0].content).toContain("defineKit")
            expect(scaffold.files[0].content).toContain('name: "commerce"')
            expect(scaffold.files[0].content).toContain('"PCI-DSS"')
            expect(scaffold.files[0].content).toContain('"payments"')
            expect(scaffold.files[1].content).toContain("raiton kit new commerce")
            expect(scaffold.files[2].content).toBe("")
        })

        it("normalise un nom libre en répertoire kebab-case", () => {
            const scaffold = scaffoldKit("Billing Center")

            expect(scaffold.kit).toBe("Billing Center")
            expect(scaffold.files.map((file) => file.path)).toEqual([
                "source/billing-center/billing-center.kit.ts",
                "source/billing-center/README.md",
                "source/billing-center/resources/.gitkeep",
            ])
            // Sans définition, version/description sont omises.
            expect(scaffold.files[0].content).toContain('name: "Billing Center"')
            expect(scaffold.files[0].content).not.toContain("version:")
            expect(scaffold.files[0].content).toContain("requires: []")
        })
    })

    describe("HTTP", () => {
        it("expose la liste, l'installation et le scaffold par HTTP", async () => {
            const app = createApp()

            const list = await request(app, "GET", "/api/kits")
            expect(list.statusCode).toBe(200)
            expect(list.body.kits.map((kit: any) => kit.name)).toEqual(["commerce", "helpdesk"])
            expect(Object.keys(list.body.kits[0]).sort()).toEqual([
                "capabilities",
                "compliance",
                "description",
                "installed",
                "name",
                "requires",
                "resources",
                "status",
                "version",
            ])

            const installed = await request(app, "POST", "/api/kits/commerce/install", {
                capabilities: {catalog: true, checkout: false},
            })
            expect(installed.statusCode).toBe(200)
            expect(installed.body.state.name).toBe("commerce")
            expect(installed.body.state.status).toBe("installed")
            expect(installed.body.state.capabilities).toEqual(["catalog"])

            const scaffold = await request(app, "GET", "/api/kits/helpdesk/scaffold")
            expect(scaffold.statusCode).toBe(200)
            expect(scaffold.body.kit).toBe("helpdesk")
            expect(scaffold.body.files).toHaveLength(3)
        })

        it("installe sans corps de requête avec les capacités par défaut", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/kits/helpdesk/install", {})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.state.capabilities).toEqual(["tickets", "sla"])
        })

        it("accepte une sélection en tableau", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/kits/commerce/install", {
                capabilities: ["subscriptions"],
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.state.capabilities).toEqual(["subscriptions"])
        })

        it("répond 400 `KIT_INVALID` pour une capacité non déclarée", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/kits/commerce/install", {
                capabilities: ["teleport"],
            })

            expect(reply.statusCode).toBe(400)
            expect(reply.body.error).toBe(true)
            expect(reply.body.errorCode).toBe("KIT_INVALID")
            expect(reply.body.statusCode).toBe(400)
            expect(reply.body.message).toBe('Kit "commerce" does not declare capability "teleport"')
        })

        it("répond 500 `KIT_INSTALL_FAILED` et marque le kit en échec", async () => {
            const broken: KitDefinition = {
                name: "paywall",
                version: "0.0.1",
                setup() {
                    throw new Error("marketplace offline")
                },
            }
            KitRegistry.register(broken)

            try {
                const app = createApp()
                const reply = await request(app, "POST", "/api/kits/paywall/install", {})

                expect(reply.statusCode).toBe(500)
                expect(reply.body.errorCode).toBe("KIT_INSTALL_FAILED")
                expect(reply.body.message).toBe(
                    'Kit "paywall" installation failed: marketplace offline',
                )

                const list = await request(app, "GET", "/api/kits")
                const entry = list.body.kits.find((kit: any) => kit.name === "paywall")
                expect(entry.status).toBe("failed")
                expect(entry.installed).toBe(false)
            } finally {
                KitRegistry.unregister("paywall")
            }
        })

        it("répond 404 `KIT_NOT_FOUND` pour un kit inconnu", async () => {
            const app = createApp()

            const install = await request(app, "POST", "/api/kits/unknown/install", {})
            expect(install.statusCode).toBe(404)
            expect(install.body.errorCode).toBe("KIT_NOT_FOUND")

            const scaffold = await request(app, "GET", "/api/kits/unknown/scaffold")
            expect(scaffold.statusCode).toBe(404)
            expect(scaffold.body.errorCode).toBe("KIT_NOT_FOUND")
        })
    })
})

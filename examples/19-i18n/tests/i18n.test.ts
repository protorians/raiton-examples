import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    I18nRuntime,
    MemoryI18nAdapter,
    createI18nKernel,
} from "@raiton/i18n"
import {I18nController} from "../source/controllers/i18n.controller.ts"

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

async function createApp() {
    I18nRuntime.reset()
    const kernel = await createI18nKernel(
        {defaultLocale: "fr", supportedLocales: ["fr", "en"], fallback: {fr: [], en: ["fr"]}},
        {adapter: new MemoryI18nAdapter()},
    )
    I18nRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(I18nController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

afterEach(() => {
    I18nRuntime.reset()
})

describe("19 — module @raiton/i18n", () => {
    describe("traduction", () => {
        it("rend un message ICU pluralisé dans la locale demandée", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/translate", {
                key: "inbox",
                locale: "en",
                count: 3,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.locale).toBe("en")
            expect(reply.body.value).toBe("You have 3 messages.")
            expect(reply.body.fallbackUsed).toBe(false)
            expect(reply.body.missing).toEqual([])
        })

        it("suit la chaîne de fallback en -> fr quand la traduction manque", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/translate", {
                key: "beta",
                locale: "en",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.value).toBe("Fonctionnalité en avant-première")
            expect(reply.body.locale).toBe("fr")
            expect(reply.body.fallbackUsed).toBe(true)
            expect(reply.body.chain).toEqual(["en", "fr"])
            expect(reply.body.source).toBe("translation")
        })
    })

    describe("négociation", () => {
        it("négocie Accept-Language, respecte les q-values et ignore les locales non supportées", async () => {
            const app = await createApp()
            const simple = await request(app, "GET", "/api/i18n/negotiate?acceptLanguage=en-US,en;q=0.9")
            const weighted = await request(app, "GET", "/api/i18n/negotiate?acceptLanguage=de-DE,fr;q=0.4,en;q=0.9")

            expect(simple.statusCode).toBe(200)
            expect(simple.body.locale).toBe("en")
            expect(simple.body.matched).toBe(true)
            expect(simple.body.source).toBe("header")
            expect(simple.body.reason).toBe("language:en")
            expect(simple.body.chain).toEqual(["en", "fr"])

            expect(weighted.statusCode).toBe(200)
            expect(weighted.body.locale).toBe("en")
            // The header is sorted by descending q-value before matching.
            expect(weighted.body.requested).toEqual(["de-DE", "en", "fr"])
            expect(weighted.body.matched).toBe(true)
            expect(weighted.body.reason).toBe("exact")
        })

        it("priorise la préférence utilisateur sur l'en-tête", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/negotiate?acceptLanguage=fr&preferred=en")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.locale).toBe("en")
            expect(reply.body.source).toBe("preference")
            expect(reply.body.reason).toBe("exact")
        })

        it("retombe sur la locale par défaut quand l'en-tête n'est pas supporté", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/negotiate?acceptLanguage=de-DE")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.locale).toBe("fr")
            expect(reply.body.matched).toBe(false)
            expect(reply.body.source).toBe("default")
            expect(reply.body.reason).toBe("unsupported")
        })
    })

    describe("messages unitaires", () => {
        it("résout un message unique et expose sa provenance", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/messages/welcome?locale=en")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.value).toBe("Welcome")
            expect(reply.body.source).toBe("translation")
            expect(reply.body.fallbackUsed).toBe(false)
            expect(reply.body.chain).toEqual(["en", "fr"])
            expect(reply.body.missing).toEqual([])
        })

        it("rend les pluriels singulier et zéro avec ?count=", async () => {
            const app = await createApp()
            const singular = await request(app, "GET", "/api/i18n/messages/inbox?locale=fr&count=1")
            const zero = await request(app, "GET", "/api/i18n/messages/inbox?locale=en&count=0")

            expect(singular.statusCode).toBe(200)
            expect(singular.body.value).toBe("Vous avez 1 message.")
            expect(singular.body.missing).toEqual([])
            expect(zero.statusCode).toBe(200)
            expect(zero.body.value).toBe("You have 0 messages.")
        })

        it("renvoie 422 quand une variable ICU est absente", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/messages/inbox?locale=fr")

            expect(reply.statusCode).toBe(422)
            expect(reply.body.code).toBe("I18N_VARIABLE_MISSING")
        })

        it("renvoie 422 quand count n'est pas numérique", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/messages/inbox?locale=fr&count=abc")

            expect(reply.statusCode).toBe(422)
            expect(reply.body.code).toBe("I18N_MESSAGE_INVALID")
        })

        it("renvoie 404 pour une clé inconnue en mode strict", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/messages/nope?locale=en")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.code).toBe("I18N_MESSAGE_NOT_FOUND")
        })
    })

    describe("formatage localisé", () => {
        it("formate un nombre et un pourcentage selon la locale", async () => {
            const app = await createApp()
            const fr = await request(app, "POST", "/api/i18n/format", {value: 1234.5, locale: "fr"})
            const en = await request(app, "POST", "/api/i18n/format", {value: 1234.5, locale: "en"})
            const percent = await request(app, "POST", "/api/i18n/format", {
                value: 0.256,
                locale: "en",
                format: "percent",
            })

            expect(fr.statusCode).toBe(200)
            expect(fr.body).toMatchObject({kind: "number", locale: "fr", format: "decimal"})
            expect(fr.body.value).toMatch(/^1[\s\u00A0\u202F]234,5$/)
            expect(en.body.value).toBe("1,234.5")
            expect(percent.body.value).toBe("26%")
            expect(percent.body.format).toBe("percent")
        })

        it("formate une devise avec le code par défaut ou explicite", async () => {
            const app = await createApp()
            const fr = await request(app, "POST", "/api/i18n/format", {
                kind: "currency",
                value: 1234.5,
                locale: "fr",
            })
            const usd = await request(app, "POST", "/api/i18n/format", {
                kind: "currency",
                value: 1234.5,
                locale: "en",
                format: "usd",
            })

            expect(fr.statusCode).toBe(200)
            expect(fr.body.format).toBe("EUR")
            expect(fr.body.value).toMatch(/234,50/)
            expect(usd.body.format).toBe("USD")
            expect(usd.body.value).toBe("$1,234.50")
        })

        it("formate une date ISO en style court", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/format", {
                kind: "date",
                value: "2026-01-15T12:00:00.000Z",
                locale: "fr",
                format: "short",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({kind: "date", locale: "fr", format: "short"})
            expect(reply.body.value).toBe("15/01/2026")
        })

        it("rejette un type de format inconnu et une valeur non numérique (422)", async () => {
            const app = await createApp()
            const kind = await request(app, "POST", "/api/i18n/format", {kind: "relative", value: 1})
            const value = await request(app, "POST", "/api/i18n/format", {value: "abc"})
            const missing = await request(app, "POST", "/api/i18n/format", {locale: "fr"})

            expect(kind.statusCode).toBe(422)
            expect(kind.body.code).toBe("I18N_MESSAGE_INVALID")
            expect(value.statusCode).toBe(422)
            expect(value.body.code).toBe("I18N_MESSAGE_INVALID")
            expect(missing.statusCode).toBe(422)
            expect(missing.body.code).toBe("I18N_MESSAGE_INVALID")
        })
    })

    describe("publication de catalogue", () => {
        it("rejette une version déjà publiée avec un contenu différent (409)", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/publish", {
                locale: "fr",
                version: "1.0.0",
                messages: [{key: "extra", value: "Extra"}],
            })

            expect(reply.statusCode).toBe(409)
            expect(reply.body.code).toBe("I18N_CATALOG_CONFLICT")
        })

        it("publie une nouvelle version et remplace la traduction active", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/publish", {
                locale: "fr",
                version: "1.1.0",
                messages: [
                    {key: "welcome", value: "Bienvenue à tous"},
                    {key: "extra", value: "Extra"},
                ],
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                namespace: "app",
                locale: "fr",
                version: "1.1.0",
                status: "active",
                messages: 2,
                translations: 2,
                created: 1,
                updated: 1,
                warnings: 0,
            })

            const translated = await request(app, "GET", "/api/i18n/messages/welcome?locale=fr")
            expect(translated.body.value).toBe("Bienvenue à tous")
        })

        it("rejette une locale non supportée et un catalogue vide (422)", async () => {
            const app = await createApp()
            const locale = await request(app, "POST", "/api/i18n/publish", {
                locale: "de",
                messages: [{key: "a", value: "b"}],
            })
            const empty = await request(app, "POST", "/api/i18n/publish", {
                locale: "fr",
                version: "2.0.0",
            })

            expect(locale.statusCode).toBe(422)
            expect(locale.body.code).toBe("I18N_LOCALE_INVALID")
            expect(empty.statusCode).toBe(422)
            expect(empty.body.code).toBe("I18N_CATALOG_INVALID")
        })
    })

    describe("surcharges tenant", () => {
        it("applique une surcharge tenant sans fuiter, et rejette une valeur vide", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/overrides", {
                tenantId: "acme",
                key: "welcome",
                locale: "fr",
                value: "Bienvenue chez Acme",
            })
            const empty = await request(app, "POST", "/api/i18n/overrides", {
                tenantId: "acme",
                key: "welcome",
                locale: "fr",
                value: "   ",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.override.tenantId).toBe("acme")
            expect(reply.body.override.key).toBe("welcome")
            expect(reply.body.override.locale).toBe("fr")
            expect(reply.body.override.version).toBe("1.0.0")
            expect(reply.body.tenantValue).toBe("Bienvenue chez Acme")
            expect(reply.body.catalogValue).toBe("Bienvenue")
            expect(reply.body.isolated).toBe(true)
            expect(empty.statusCode).toBe(422)
            expect(empty.body.code).toBe("I18N_OVERRIDE_INVALID")
        })
    })

    describe("inventaire et santé", () => {
        it("liste les locales, leur chaîne de fallback et les catalogues", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/locales")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(2)
            expect(reply.body.locales.map((locale: any) => locale.code).sort()).toEqual(["en", "fr"])
            expect(reply.body.locales.find((locale: any) => locale.code === "en").chain).toEqual(["en", "fr"])
            expect(reply.body.locales.find((locale: any) => locale.code === "en").fallback).toEqual(["fr"])
            expect(reply.body.catalogs).toHaveLength(2)
            expect(reply.body.catalogs.every((catalog: any) => catalog.status === "active")).toBe(true)
            expect(reply.body.catalogs.every((catalog: any) => catalog.version === "1.0.0")).toBe(true)
        })

        it("valide un template ICU et expose ses variables", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/i18n/validate", {
                message: "Vous avez {count, plural, one {# message} other {# messages}}.",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.valid).toBe(true)
            expect(reply.body.variables).toEqual(["count"])
            expect(reply.body.formats).toEqual(["plural"])
        })

        it("rejette un template ICU mal formé ou vide avec 422", async () => {
            const app = await createApp()
            const malformed = await request(app, "POST", "/api/i18n/validate", {
                message: "Bonjour {name",
            })
            const empty = await request(app, "POST", "/api/i18n/validate", {message: "  "})

            expect(malformed.statusCode).toBe(422)
            expect(malformed.body.code).toBe("I18N_MESSAGE_INVALID")
            expect(empty.statusCode).toBe(422)
            expect(empty.body.code).toBe("I18N_MESSAGE_INVALID")
        })

        it("expose la santé du kernel i18n", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/i18n/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.defaultLocale).toBe("fr")
            expect(reply.body.mode).toBe("single")
            expect(reply.body.capabilities).toContain("icu")
            expect(reply.body.counts.locales).toBe(2)
        })
    })
})

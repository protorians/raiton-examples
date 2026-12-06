import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {CatalogController} from "../source/controllers/catalog.controller.ts"
import {registerRootRoutes} from "../source/routes.ts"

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

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(CatalogController, app)
    registerRootRoutes(app)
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

/** Enveloppe d'erreur commune à tous les refus du framework. */
function expectEnvelope(reply: MockReply, statusCode: number, code: string) {
    expect(reply.statusCode).toBe(statusCode)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        code,
        statusCode,
    })
    expect(reply.body.docsUrl).toStartWith("https://protorians.github.io/raiton.docs/en/docs/6.x/")
    expect(reply.body.requestId).toBeString()
}

describe("02 — routing", () => {
    describe("pagination et filtres de la liste", () => {
        it("pagine avec des valeurs exactes", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog?page=2&limit=2")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                page: 2,
                limit: 2,
                total: 5,
                items: [
                    {id: "3", title: "Écran 27 pouces", category: "affichage", inStock: false},
                    {id: "4", title: "Casque audio", category: "audio", inStock: true},
                ],
            })
        })

        it("applique les valeurs par défaut sans query string", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.page).toBe(1)
            expect(reply.body.limit).toBe(10)
            expect(reply.body.total).toBe(5)
            expect(reply.body.items.map((item: any) => item.id)).toEqual(["1", "2", "3", "4", "5"])
        })

        it("borne les paramètres de pagination invalides", async () => {
            const app = createApp()

            // `0` is falsy after `parseInt`, so `page` falls back to 1 while
            // `limit` falls back to its default (10) instead of being clamped.
            const low = await request(app, "GET", "/api/catalog?page=0&limit=0")
            expect(low.statusCode).toBe(200)
            expect(low.body.page).toBe(1)
            expect(low.body.limit).toBe(10)

            const high = await request(app, "GET", "/api/catalog?page=abc&limit=999")
            expect(high.statusCode).toBe(200)
            expect(high.body.page).toBe(1)
            expect(high.body.limit).toBe(50)
            expect(high.body.items).toHaveLength(5)

            const negative = await request(app, "GET", "/api/catalog?page=-2")
            expect(negative.body.page).toBe(1)

            // `parseInt` keeps the integer part: `2.9` is page size 2.
            const decimal = await request(app, "GET", "/api/catalog?limit=2.9")
            expect(decimal.body.limit).toBe(2)
            expect(decimal.body.items).toHaveLength(2)
        })

        it("renvoie une page vide au-delà de la dernière", async () => {
            const app = createApp()

            // With 5 rows and a page size of 2, page 3 still has one row.
            const last = await request(app, "GET", "/api/catalog?page=3&limit=2")
            expect(last.statusCode).toBe(200)
            expect(last.body.page).toBe(3)
            expect(last.body.total).toBe(5)
            expect(last.body.items.map((item: any) => item.id)).toEqual(["5"])

            // Page 4 starts past the end: the page is empty, `total` is not.
            const beyond = await request(app, "GET", "/api/catalog?page=4&limit=2")
            expect(beyond.statusCode).toBe(200)
            expect(beyond.body.page).toBe(4)
            expect(beyond.body.total).toBe(5)
            expect(beyond.body.items).toEqual([])
        })

        it("garde la dernière valeur d'un paramètre répété", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog?page=2&page=3")

            // `URLSearchParams` folds repeated keys: the last one wins.
            expect(reply.body.page).toBe(3)
            expect(reply.body.items).toEqual([])
        })

        it("filtre par catégorie exacte et insensible à la casse", async () => {
            const app = createApp()

            const audio = await request(app, "GET", "/api/catalog?category=audio")
            expect(audio.statusCode).toBe(200)
            expect(audio.body.total).toBe(1)
            expect(audio.body.items[0].id).toBe("4")

            const upper = await request(app, "GET", "/api/catalog?category=AUDIO")
            expect(upper.body.total).toBe(1)

            const padded = await request(app, "GET", "/api/catalog?category=%20audio%20")
            expect(padded.body.total).toBe(1)

            // Exact match: `audio` is not a substring filter here.
            const unknown = await request(app, "GET", "/api/catalog?category=audi")
            expect(unknown.statusCode).toBe(200)
            expect(unknown.body.total).toBe(0)
            expect(unknown.body.items).toEqual([])
        })

        it("filtre par disponibilité et combine les filtres", async () => {
            const app = createApp()

            const outOfStock = await request(app, "GET", "/api/catalog?inStock=false")
            expect(outOfStock.body.total).toBe(1)
            expect(outOfStock.body.items[0].id).toBe("3")

            const available = await request(app, "GET", "/api/catalog?inStock=true")
            expect(available.body.total).toBe(4)

            const combined = await request(app, "GET", "/api/catalog?category=p%C3%A9riph%C3%A9riques&inStock=true")
            expect(combined.body.total).toBe(2)
            expect(combined.body.items.map((item: any) => item.id)).toEqual(["1", "2"])

            const empty = await request(app, "GET", "/api/catalog?category=affichage&inStock=true")
            expect(empty.body.total).toBe(0)

            const invalid = await request(app, "GET", "/api/catalog?inStock=yes")
            expectEnvelope(invalid, 400, "INVALID_IN_STOCK_FILTER")
            expect(invalid.body.errorCode).toBe("INVALID_IN_STOCK_FILTER")
        })
    })

    describe("paramètres d'URL", () => {
        it("lit un identifiant et renvoie la ressource exacte", async () => {
            const app = createApp()

            const found = await request(app, "GET", "/api/catalog/4")
            expect(found.statusCode).toBe(200)
            expect(found.body).toEqual({
                id: "4",
                title: "Casque audio",
                category: "audio",
                inStock: true,
            })

            const missing = await request(app, "GET", "/api/catalog/999")
            expectEnvelope(missing, 404, "ARTICLE_NOT_FOUND")
            expect(missing.body.message).toBe("Article introuvable : 999")
            expect(missing.body.errorCode).toBe("ARTICLE_NOT_FOUND")
        })

        it("ne convertit pas le segment d'URL", async () => {
            const app = createApp()

            // Leading zeros are preserved: IDs stay strings, never numbers.
            const padded = await request(app, "GET", "/api/catalog/03")
            expect(padded.statusCode).toBe(404)
            expect(padded.body.errorCode).toBe("ARTICLE_NOT_FOUND")
            expect(padded.body.message).toBe("Article introuvable : 03")

            // Percent-encoding is not decoded by the router.
            const encoded = await request(app, "GET", "/api/catalog/1%20")
            expect(encoded.statusCode).toBe(404)
            expect(encoded.body.message).toBe("Article introuvable : 1%20")

            // Static matching is case-sensitive: `SEARCH` is an identifier.
            const upper = await request(app, "GET", "/api/catalog/SEARCH")
            expect(upper.statusCode).toBe(404)
            expect(upper.body.errorCode).toBe("ARTICLE_NOT_FOUND")
        })

        it("retombe sur le 404 du framework pour un chemin plus profond", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog/1/extra")

            expectEnvelope(reply, 404, "NOT_FOUND")
            expect(reply.body.message).toBe("Not Found")
            // Framework 404s carry no business `errorCode`.
            expect(reply.body.errorCode).toBeUndefined()
        })
    })

    describe("routes statiques", () => {
        it("fait gagner /search sur /:id et décode la query", async () => {
            const app = createApp()

            // `search` is a static segment: it wins over the `:id` route even
            // though `/:id` is declared first.
            const all = await request(app, "GET", "/api/catalog/search?q=p%C3%A9riph")
            expect(all.statusCode).toBe(200)
            expect(all.body.query).toBe("périph")
            expect(all.body.inStock).toBeNull()
            expect(all.body.total).toBe(2)
            expect(all.body.items.map((item: any) => item.id)).toEqual(["1", "2"])

            const decoded = await request(app, "GET", "/api/catalog/search?q=%C3%A9cran")
            expect(decoded.body.query).toBe("écran")
            expect(decoded.body.total).toBe(1)

            const available = await request(app, "GET", "/api/catalog/search?q=écran&inStock=false")
            expect(available.statusCode).toBe(200)
            expect(available.body.inStock).toBe(false)
            expect(available.body.items).toHaveLength(1)
            expect(available.body.items[0].id).toBe("3")

            const insensitive = await request(app, "GET", "/api/catalog/search?q=AUDIO")
            expect(insensitive.body.total).toBe(1)
        })

        it("renvoie une liste vide quand la recherche ne matche rien", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog/search?q=inexistant")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.total).toBe(0)
            expect(reply.body.items).toEqual([])
        })

        it("valide les filtres de recherche avant le handler", async () => {
            const app = createApp()

            const blank = await request(app, "GET", "/api/catalog/search")
            expectEnvelope(blank, 400, "SEARCH_QUERY_REQUIRED")
            expect(blank.body.errorCode).toBe("SEARCH_QUERY_REQUIRED")

            // Spaces survive URL decoding, then `trim()` makes `q` empty.
            const spaces = await request(app, "GET", "/api/catalog/search?q=+")
            expect(spaces.statusCode).toBe(400)
            expect(spaces.body.errorCode).toBe("SEARCH_QUERY_REQUIRED")

            const invalid = await request(app, "GET", "/api/catalog/search?q=audio&inStock=yes")
            expectEnvelope(invalid, 400, "INVALID_IN_STOCK_FILTER")

            // The literal filter is case-sensitive: `TRUE` is rejected.
            const upper = await request(app, "GET", "/api/catalog/search?q=audio&inStock=TRUE")
            expect(upper.statusCode).toBe(400)
            expect(upper.body.errorCode).toBe("INVALID_IN_STOCK_FILTER")
        })

        it("agrège le catalogue sur une autre route statique", async () => {
            const reply = await request(createApp(), "GET", "/api/catalog/stats")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                total: 5,
                inStock: 4,
                outOfStock: 1,
                byCategory: {
                    "périphériques": 2,
                    "affichage": 1,
                    "audio": 1,
                    "vidéo": 1,
                },
            })
        })
    })

    describe("écriture", () => {
        it("crée une ressource en 201 avec un identifiant incrémental", async () => {
            const app = createApp()

            const first = await request(app, "POST", "/api/catalog", {
                title: "Station d'accueil",
                category: "connectique",
            })

            expect(first.statusCode).toBe(201)
            expect(first.body).toEqual({
                statusCode: 201,
                data: {
                    id: "6",
                    title: "Station d'accueil",
                    category: "connectique",
                    inStock: true,
                },
            })

            const second = await request(app, "POST", "/api/catalog", {title: "Câble USB-C"})
            expect(second.body.data.id).toBe("7")
            expect(second.body.data.category).toBe("divers")

            const read = await request(app, "GET", "/api/catalog/6")
            expect(read.statusCode).toBe(200)
            expect(read.body.title).toBe("Station d'accueil")
        })

        it("normalise le titre et refuse les titres vides", async () => {
            const app = createApp()

            const padded = await request(app, "POST", "/api/catalog", {
                title: "  Dock  ",
                category: "   ",
            })
            expect(padded.statusCode).toBe(201)
            expect(padded.body.data.title).toBe("Dock")
            expect(padded.body.data.category).toBe("divers")

            const blank = await request(app, "POST", "/api/catalog", {title: "   "})
            expectEnvelope(blank, 400, "TITLE_REQUIRED")
            expect(blank.body.errorCode).toBe("TITLE_REQUIRED")

            const missing = await request(app, "POST", "/api/catalog", {})
            expect(missing.statusCode).toBe(400)
            expect(missing.body.errorCode).toBe("TITLE_REQUIRED")

            // No partial write: the failed requests did not append anything.
            const list = await request(app, "GET", "/api/catalog")
            expect(list.body.total).toBe(6)
        })

        it("remplace entièrement une ressource avec PUT", async () => {
            const app = createApp()

            const replaced = await request(app, "PUT", "/api/catalog/1", {
                title: "Clavier silencieux",
                category: "bureautique",
                inStock: false,
            })

            expect(replaced.statusCode).toBe(200)
            expect(replaced.body).toEqual({
                id: "1",
                title: "Clavier silencieux",
                category: "bureautique",
                inStock: false,
            })

            const partial = await request(app, "PUT", "/api/catalog/1", {
                title: "Sans catégorie",
            })
            expect(partial.statusCode).toBe(400)
            expect(partial.body.errorCode).toBe("INVALID_REPLACEMENT")

            // `inStock` must be a real boolean, not the string "true".
            const coerced = await request(app, "PUT", "/api/catalog/1", {
                title: "Clavier",
                category: "bureautique",
                inStock: "true",
            })
            expect(coerced.statusCode).toBe(400)
            expect(coerced.body.errorCode).toBe("INVALID_REPLACEMENT")

            const missing = await request(app, "PUT", "/api/catalog/999", {
                title: "Fantôme",
                category: "divers",
                inStock: true,
            })
            expect(missing.statusCode).toBe(404)
            expect(missing.body.errorCode).toBe("ARTICLE_NOT_FOUND")
        })

        it("met à jour partiellement sans écraser les autres champs", async () => {
            const app = createApp()

            const updated = await request(app, "PATCH", "/api/catalog/2", {inStock: false})
            expect(updated.statusCode).toBe(200)
            expect(updated.body).toEqual({
                id: "2",
                title: "Souris ergonomique",
                category: "périphériques",
                inStock: false,
            })

            const renamed = await request(app, "PATCH", "/api/catalog/2", {title: "Souris verticale"})
            expect(renamed.body.title).toBe("Souris verticale")
            expect(renamed.body.inStock).toBe(false)

            const missing = await request(app, "PATCH", "/api/catalog/999", {title: "Fantôme"})
            expect(missing.statusCode).toBe(404)
            expect(missing.body.errorCode).toBe("ARTICLE_NOT_FOUND")
        })

        it("supprime en 204 puis renvoie 404", async () => {
            const app = createApp()

            const removed = await request(app, "DELETE", "/api/catalog/2")
            expect(removed.statusCode).toBe(204)

            const missing = await request(app, "GET", "/api/catalog/2")
            expect(missing.statusCode).toBe(404)

            // Deleting twice is a 404, not a silent success.
            const again = await request(app, "DELETE", "/api/catalog/2")
            expect(again.statusCode).toBe(404)
            expect(again.body.errorCode).toBe("ARTICLE_NOT_FOUND")

            const stats = await request(app, "GET", "/api/catalog/stats")
            expect(stats.body.total).toBe(4)
            expect(stats.body.inStock).toBe(3)
        })

        it("restocke un article en rupture une seule fois", async () => {
            const app = createApp()

            const restocked = await request(app, "POST", "/api/catalog/3/restock")
            expect(restocked.statusCode).toBe(200)
            expect(restocked.body).toEqual({
                id: "3",
                title: "Écran 27 pouces",
                category: "affichage",
                inStock: true,
            })

            const again = await request(app, "POST", "/api/catalog/3/restock")
            expectEnvelope(again, 409, "ALREADY_IN_STOCK")
            expect(again.body.errorCode).toBe("ALREADY_IN_STOCK")
            expect(again.body.message).toBe("Article déjà en stock : 3")

            const already = await request(app, "POST", "/api/catalog/1/restock")
            expect(already.statusCode).toBe(409)

            const unknown = await request(app, "POST", "/api/catalog/999/restock")
            expect(unknown.statusCode).toBe(404)
            expect(unknown.body.errorCode).toBe("ARTICLE_NOT_FOUND")

            const stats = await request(app, "GET", "/api/catalog/stats")
            expect(stats.body.outOfStock).toBe(0)
        })
    })

    describe("méthodes et enveloppes d'erreur", () => {
        it("répond 405 avec le verbe autorisé et un hint", async () => {
            const app = createApp()

            const reply = await request(app, "POST", "/api/catalog/1")
            expectEnvelope(reply, 405, "METHOD_NOT_ALLOWED")
            expect(reply.body.allowed).toEqual(["GET"])
            expect(reply.body.hint).toBe("Use one of: GET.")

            // `allowed` lists the first registered route for the path: `POST
            // /catalog` exists but is not reported here.
            const collection = await request(app, "DELETE", "/api/catalog")
            expect(collection.statusCode).toBe(405)
            expect(collection.body.allowed).toEqual(["GET"])

            const options = await request(app, "OPTIONS", "/api/catalog")
            expect(options.statusCode).toBe(405)
        })

        it("répond 404 avec l'enveloppe standard pour une route inconnue", async () => {
            const reply = await request(createApp(), "GET", "/api/does-not-exist")

            expectEnvelope(reply, 404, "NOT_FOUND")
            expect(reply.body.message).toBe("Not Found")
            expect(Object.keys(reply.body).sort()).toEqual([
                "code",
                "docsUrl",
                "error",
                "hint",
                "message",
                "requestId",
                "schemaVersion",
                "statusCode",
            ])
        })
    })

    describe("routes manuelles", () => {
        it("sert /time avec un horodatage ISO", async () => {
            const app = createApp()

            const reply = await request(app, "GET", "/api/time")
            expect(reply.statusCode).toBe(200)
            expect(Object.keys(reply.body)).toEqual(["now"])
            expect(new Date(reply.body.now).toISOString()).toBe(reply.body.now)

            const withSlash = await request(app, "GET", "/api/time/")
            expect(withSlash.statusCode).toBe(200)
        })

        it("expose params et query dans le contexte brut", async () => {
            const app = createApp()

            const echo = await request(app, "GET", "/api/echo/42?lang=fr")
            expect(echo.statusCode).toBe(200)
            expect(echo.body).toEqual({id: "42", query: {lang: "fr"}})

            const nested = await request(app, "GET", "/api/echo/42/comments?lang=fr")
            expect(nested.statusCode).toBe(200)
            expect(nested.body).toEqual({
                id: "42",
                section: "comments",
                query: {lang: "fr"},
            })

            const repeated = await request(app, "GET", "/api/echo/42?lang=fr&lang=en")
            expect(repeated.body.query).toEqual({lang: "en"})

            const raw = await request(app, "GET", "/api/echo/a%20b")
            expect(raw.body.id).toBe("a%20b")

            const deeper = await request(app, "GET", "/api/echo/a/b/c")
            expect(deeper.statusCode).toBe(404)
            expect(deeper.body.code).toBe("NOT_FOUND")

            const incomplete = await request(app, "GET", "/api/echo")
            expect(incomplete.statusCode).toBe(404)
        })
    })
})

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

describe("02 — routing", () => {
    it("pagine avec les paramètres de query", async () => {
        const reply = await request(createApp(), "GET", "/api/catalog?page=2&limit=2")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.page).toBe(2)
        expect(reply.body.limit).toBe(2)
        expect(reply.body.total).toBe(5)
        expect(reply.body.items).toHaveLength(2)
        expect(reply.body.items[0].id).toBe("3")
    })

    it("lit un paramètre d'URL et renvoie 404 avec un code métier", async () => {
        const app = createApp()

        const found = await request(app, "GET", "/api/catalog/4")
        expect(found.statusCode).toBe(200)
        expect(found.body.title).toBe("Casque audio")

        const missing = await request(app, "GET", "/api/catalog/999")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.message).toBe("Article introuvable : 999")
        expect(missing.body.errorCode).toBe("ARTICLE_NOT_FOUND")
    })

    it("crée une ressource en 201", async () => {
        const reply = await request(createApp(), "POST", "/api/catalog", {
            title: "Station d'accueil",
            category: "connectique",
        })

        expect(reply.statusCode).toBe(201)
        expect(reply.body.data.title).toBe("Station d'accueil")
        expect(reply.body.data.category).toBe("connectique")
    })

    it("met à jour partiellement puis supprime", async () => {
        const app = createApp()

        const updated = await request(app, "PATCH", "/api/catalog/2", {inStock: false})
        expect(updated.statusCode).toBe(200)
        expect(updated.body.inStock).toBe(false)

        const removed = await request(app, "DELETE", "/api/catalog/2")
        expect(removed.statusCode).toBe(204)

        const missing = await request(app, "GET", "/api/catalog/2")
        expect(missing.statusCode).toBe(404)
    })

    it("expose les routes manuelles et leur contexte", async () => {
        const app = createApp()

        const time = await request(app, "GET", "/api/time")
        expect(time.statusCode).toBe(200)
        expect(time.body.now).toBeString()

        const echo = await request(app, "GET", "/api/echo/42?lang=fr")
        expect(echo.statusCode).toBe(200)
        expect(echo.body.id).toBe("42")
        expect(echo.body.query.lang).toBe("fr")
    })
})

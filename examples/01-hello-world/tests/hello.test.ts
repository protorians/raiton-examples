import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {HelloController} from "../source/controllers/hello.controller.ts"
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
    compileController(HelloController, app)
    registerRootRoutes(app)
    return app
}

async function request(app: Application, method: string, url: string) {
    const reply = new MockReply()
    await app.handle({method, url, headers: new Headers()}, reply as any)
    return reply
}

describe("01 — hello world", () => {
    const app = createApp()

    it("répond sur GET /api/hello", async () => {
        const reply = await request(app, "GET", "/api/hello")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({message: "Hello from Raiton"})
    })

    it("lit un paramètre de route", async () => {
        const reply = await request(app, "GET", "/api/hello/Ada")

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({message: "Hello, Ada !", name: "Ada"})
    })

    it("sert une route déclarée manuellement", async () => {
        const reply = await request(app, "GET", "/api/ping")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.pong).toBe(true)
        expect(reply.body.timestamp).toBeString()
    })
})

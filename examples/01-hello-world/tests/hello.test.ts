import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {openApiPlugin} from "raiton/framework"
import {HelloController} from "../source/controllers/hello.controller.ts"
import {registerRootRoutes} from "../source/routes.ts"

const DOCS_TITLE = "Raiton Examples — Hello world"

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

    type(value: string) {
        this.headers.set("content-type", value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

interface CreateAppOptions {
    docs?: boolean
}

function createApp(options: CreateAppOptions = {}) {
    const app = new Application({prefix: "/api"})
    compileController(HelloController, app)
    registerRootRoutes(app)

    if (options.docs) {
        app.register(openApiPlugin({
            route: "/docs",
            endpoint: "/docs/json",
            title: DOCS_TITLE,
            version: "0.1.0",
        }))
    }

    return app
}

async function request(app: Application, method: string, url: string) {
    const reply = new MockReply()
    await app.handle({method, url, headers: new Headers()}, reply as any)
    return reply
}

describe("01 — hello world", () => {
    describe("GET /api/hello", () => {
        const app = createApp()

        it("returns the default greeting with an exact payload", async () => {
            const reply = await request(app, "GET", "/api/hello")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({message: "Hello from Raiton"})
            // The optional `name` field must be absent, not `undefined`.
            expect(Object.keys(reply.body)).toEqual(["message"])
        })

        it("treats a trailing slash as the same route", async () => {
            const withSlash = await request(app, "GET", "/api/hello/")
            const withoutSlash = await request(app, "GET", "/api/hello")

            expect(withSlash.statusCode).toBe(200)
            expect(withSlash.body).toEqual(withoutSlash.body)
        })

        it("ignores an unexpected query string", async () => {
            const reply = await request(app, "GET", "/api/hello?verbose=1&lang=fr")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({message: "Hello from Raiton"})
        })
    })

    describe("GET /api/hello/:name", () => {
        const app = createApp()

        it("reads a route parameter and binds it to the handler", async () => {
            const reply = await request(app, "GET", "/api/hello/Ada")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({message: "Hello, Ada !", name: "Ada"})
        })

        it("passes the exact path segment, including digits and hyphens", async () => {
            const reply = await request(app, "GET", "/api/hello/user-42")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.name).toBe("user-42")
            expect(reply.body.message).toBe("Hello, user-42 !")
        })

        it("does not URL-decode the path segment", async () => {
            const reply = await request(app, "GET", "/api/hello/Ada%20Lovelace")

            expect(reply.statusCode).toBe(200)
            // The router extracts the raw segment: percent-encoding is kept.
            expect(reply.body.name).toBe("Ada%20Lovelace")
        })

        it("does not match a deeper path", async () => {
            const reply = await request(app, "GET", "/api/hello/Ada/extra")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.code).toBe("NOT_FOUND")
        })
    })

    describe("error envelope", () => {
        const app = createApp()

        it("returns a structured 404 for an unknown route", async () => {
            const reply = await request(app, "GET", "/api/does-not-exist")

            expect(reply.statusCode).toBe(404)
            expect(reply.body).toMatchObject({
                error: true,
                schemaVersion: "1.0.0",
                code: "NOT_FOUND",
                statusCode: 404,
                message: "Not Found",
            })
            expect(reply.body.docsUrl).toBeString()
            expect(reply.body.requestId).toBeString()
        })

        it("returns 405 with the allowed methods for a known path", async () => {
            const reply = await request(app, "POST", "/api/hello")

            expect(reply.statusCode).toBe(405)
            expect(reply.body.code).toBe("METHOD_NOT_ALLOWED")
            expect(reply.body.allowed).toEqual(["GET"])
            expect(reply.body.hint).toBe("Use one of: GET.")
        })

        it("does not serve HEAD implicitly", async () => {
            const reply = await request(app, "HEAD", "/api/hello")

            expect(reply.statusCode).toBe(405)
            expect(reply.body.allowed).toEqual(["GET"])
        })
    })

    describe("manual routes", () => {
        const app = createApp()

        it("serves GET /api/ping with an ISO timestamp", async () => {
            const reply = await request(app, "GET", "/api/ping")

            expect(reply.statusCode).toBe(200)
            expect(Object.keys(reply.body).sort()).toEqual(["pong", "timestamp"])
            expect(reply.body.pong).toBe(true)
            expect(reply.body.timestamp).toBeString()
            expect(new Date(reply.body.timestamp).toISOString()).toBe(reply.body.timestamp)
        })

        it("ignores the query string on GET /api/ping", async () => {
            const reply = await request(app, "GET", "/api/ping?cache=false")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.pong).toBe(true)
        })

        it("serves GET /api/health with uptime and runtime", async () => {
            const first = await request(app, "GET", "/api/health")
            const second = await request(app, "GET", "/api/health")

            expect(first.statusCode).toBe(200)
            expect(Object.keys(first.body).sort()).toEqual([
                "runtime",
                "status",
                "uptimeSeconds",
            ])
            expect(first.body.status).toBe("ok")
            expect(first.body.runtime).toBe("bun")
            expect(first.body.uptimeSeconds).toBeInteger()
            expect(first.body.uptimeSeconds).toBeGreaterThanOrEqual(0)
            expect(second.body.uptimeSeconds).toBeGreaterThanOrEqual(first.body.uptimeSeconds)
        })
    })

    describe("OpenAPI documentation", () => {
        it("is absent when the plugin is not registered", async () => {
            const reply = await request(createApp(), "GET", "/api/docs/json")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.code).toBe("NOT_FOUND")
        })

        it("serves the HTML page as text/html", async () => {
            const reply = await request(createApp({docs: true}), "GET", "/api/docs")

            expect(reply.statusCode).toBe(200)
            expect(reply.headers.get("content-type")).toBe("text/html")
            expect(reply.body).toBeString()
            expect(reply.body).toContain("<redoc")
            expect(reply.body).toContain("spec-url=\"docs/json\"")
            expect(reply.body).toContain(DOCS_TITLE)
        })

        it("exports a JSON document containing both hello routes", async () => {
            const reply = await request(createApp({docs: true}), "GET", "/api/docs/json")

            expect(reply.statusCode).toBe(200)
            expect(reply.headers.get("content-type")).toBe("application/json")
            expect(reply.body.openapi).toBe("3.0.0")
            expect(reply.body.info).toMatchObject({title: DOCS_TITLE, version: "0.1.0"})
            expect(Object.keys(reply.body.paths).sort()).toEqual(["/hello/", "/hello/:name"])
        })

        it("documents the output contract of the default greeting", async () => {
            const reply = await request(createApp({docs: true}), "GET", "/api/docs/json")
            const operation = reply.body.paths["/hello/"].get
            const schema = operation.responses["200"].content["application/json"].schema

            expect(operation.summary).toBe("Default greeting")
            expect(operation.tags).toEqual([{name: "hello"}])
            expect(operation.responses["200"].description).toBeString()
            expect(schema.type).toBe("object")
            expect(schema.required).toEqual(["message"])
            expect(Object.keys(schema.properties).sort()).toEqual(["message", "name"])
        })
    })
})

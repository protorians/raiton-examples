import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {AdminController} from "../source/controllers/admin.controller.ts"
import {PublicController} from "../source/controllers/public.controller.ts"
import {registerGlobalMiddleware} from "../source/middleware/index.ts"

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
    registerGlobalMiddleware(app)
    compileController(PublicController, app)
    compileController(AdminController, app)
    return app
}

async function request(
    app: Application,
    url: string,
    headers: Record<string, string> = {},
) {
    const reply = new MockReply()
    await app.handle(
        {method: "GET", url, headers: new Headers(headers)},
        reply as any,
    )
    return reply
}

describe("05 — middleware & guards", () => {
    it("ajoute un identifiant et un temps de réponse aux routes publiques", async () => {
        const reply = await request(createApp(), "/api/public")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.message).toBe("Accessible sans authentification")
        expect(reply.headers.get("x-request-id")).toBeString()
        expect(reply.headers.get("x-response-time")).toEndWith("ms")
    })

    it("refuse une route protégée sans token", async () => {
        const reply = await request(createApp(), "/api/admin/profile")

        expect(reply.statusCode).toBe(401)
        expect(reply.body.errorCode).toBe("UNAUTHORIZED")
    })

    it("laisse passer un membre sur une route authentifiée", async () => {
        const reply = await request(createApp(), "/api/admin/profile", {
            authorization: "Bearer demo",
        })

        expect(reply.statusCode).toBe(200)
        expect(reply.body.user).toEqual({id: "user_demo", role: "member"})
    })

    it("réserve le dashboard aux administrateurs", async () => {
        const member = await request(createApp(), "/api/admin/dashboard", {
            authorization: "Bearer demo",
        })
        expect(member.statusCode).toBe(403)
        expect(member.body.errorCode).toBe("FORBIDDEN")

        const admin = await request(createApp(), "/api/admin/dashboard", {
            authorization: "Bearer demo",
            "x-user-role": "admin",
        })
        expect(admin.statusCode).toBe(200)
        expect(admin.body.user.role).toBe("admin")
        expect(admin.body.message).toBe("Bienvenue dans le tableau de bord")
        expect(admin.headers.get("x-request-id")).toBeString()
    })
})

import "reflect-metadata"
import {beforeAll, describe, expect, it} from "bun:test"
import {Application, AuthManager, compileController} from "raiton/core"
import {createJwtStrategy} from "raiton/auth"
import type {AuthStrategyDefinition} from "raiton/types"
import {AuthController} from "../source/controllers/auth.controller.ts"
import {
    JWT_AUDIENCE,
    JWT_ISSUER,
    JWT_SECRET_ENV,
} from "../source/auth/auth.constants.ts"
import {signDemoToken} from "../source/auth/demo-token.ts"

const SECRET = "test-secret-raiton-examples"

const jwtDefinition: AuthStrategyDefinition = {
    type: "jwt",
    secretEnv: JWT_SECRET_ENV,
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
}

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

beforeAll(() => {
    process.env[JWT_SECRET_ENV] = SECRET

    const manager = AuthManager.current
    manager.reset()
    manager.configure({
        enabled: true,
        defaultStrategy: "jwt",
        challenge: "bearer",
        strategies: {jwt: jwtDefinition},
        roles: {source: "roles", match: "exact"},
        scopes: {source: "scopes", separator: " ", match: "exact"},
    })
    manager.register(createJwtStrategy("jwt", jwtDefinition))
})

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(AuthController, app)
    return app
}

async function request(app: Application, url: string, token?: string) {
    const reply = new MockReply()
    const headers = new Headers()

    if (token) headers.set("authorization", `Bearer ${token}`)

    await app.handle({method: "GET", url, headers}, reply as any)
    return reply
}

const memberToken = () => signDemoToken({sub: "user_member", roles: ["member"]})
const adminToken = () => signDemoToken({
    sub: "user_admin",
    roles: ["admin"],
    scopes: ["reports:read"],
})

describe("06 — auth JWT", () => {
    it("laisse passer une route publique sans token", async () => {
        const reply = await request(createApp(), "/api/auth/public")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.message).toBe("Cette route ne demande aucun token")
    })

    it("renvoie 401 sans token et un challenge Bearer", async () => {
        const reply = await request(createApp(), "/api/auth/me")

        expect(reply.statusCode).toBe(401)
        expect(reply.body.code).toBe("UNAUTHENTICATED")
        expect(reply.headers.get("www-authenticate")).toContain("Bearer")
    })

    it("expose le principal authentifié", async () => {
        const reply = await request(createApp(), "/api/auth/me", memberToken())

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toEqual({
            id: "user_member",
            strategy: "jwt",
            roles: ["member"],
            scopes: [],
        })
    })

    it("applique les rôles et les scopes", async () => {
        const app = createApp()

        const memberAdmin = await request(app, "/api/auth/admin", memberToken())
        expect(memberAdmin.statusCode).toBe(403)
        expect(memberAdmin.body.code).toBe("FORBIDDEN")

        const admin = await request(app, "/api/auth/admin", adminToken())
        expect(admin.statusCode).toBe(200)
        expect(admin.body.user.id).toBe("user_admin")

        const memberReports = await request(app, "/api/auth/reports", memberToken())
        expect(memberReports.statusCode).toBe(403)

        const adminReports = await request(app, "/api/auth/reports", adminToken())
        expect(adminReports.statusCode).toBe(200)
    })

    it("autorise l'anonymat sur une route optionnelle", async () => {
        const app = createApp()

        const anonymous = await request(app, "/api/auth/optional")
        expect(anonymous.statusCode).toBe(200)
        expect(anonymous.body.authenticated).toBe(false)

        const authenticated = await request(app, "/api/auth/optional", memberToken())
        expect(authenticated.statusCode).toBe(200)
        expect(authenticated.body.authenticated).toBe(true)
        expect(authenticated.body.user.id).toBe("user_member")
    })

    it("rejette un token invalide", async () => {
        const reply = await request(createApp(), "/api/auth/me", "token-invalide")

        expect(reply.statusCode).toBe(401)
        expect(reply.body.code).toBe("UNAUTHENTICATED")
    })
})

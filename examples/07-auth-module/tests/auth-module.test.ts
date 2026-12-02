import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, AuthManager, RaitonConfig, compileController} from "raiton/core"
import {createJwtStrategy} from "raiton/auth"
import type {AuthStrategyDefinition} from "raiton/types"
import {
    AuthController,
    AuthRuntime,
    MemoryAuthAdapter,
    OrganizationController,
    createAuthKernel,
    registerAuthVerifiers,
    type AuthKernel,
} from "@raiton/auth"
import {WorkspaceController} from "../source/controllers/workspace.controller.ts"

process.env.AUTH_ACCESS_TOKEN_SECRET = "test-example-secret-at-least-32-characters"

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

interface RequestOptions {
    token?: string
    tenant?: string
    body?: unknown
}

async function request(
    app: Application,
    method: string,
    url: string,
    options: RequestOptions = {},
) {
    const reply = new MockReply()
    const headers = new Headers()
    if (options.token) headers.set("authorization", `Bearer ${options.token}`)
    if (options.tenant) headers.set("x-organization-id", options.tenant)
    if (options.body) headers.set("content-type", "application/json")

    await app.handle({method, url, headers, body: options.body}, reply as any)
    return reply
}

function setup(): {auth: AuthKernel; app: Application} {
    AuthManager.current.reset()
    AuthRuntime.reset()
    // Force la validation de sortie au moment de compiler chaque route : c'est
    // ce mode qui a révélé un conflit entre un handler nommé `keys` et
    // `Array.prototype.keys` dans le validateur Raiton.
    RaitonConfig.current.set("validation", {responses: true})

    const auth = createAuthKernel({
        mode: "multi",
        capabilities: ["identity", "organizations", "access-control"],
        notifications: {fallback: "sync"},
    }, {
        adapter: new MemoryAuthAdapter(),
        validateSecrets: false,
    })

    AuthRuntime.use(auth)
    registerAuthVerifiers(auth)

    const jwt: AuthStrategyDefinition = {
        type: "jwt",
        verify: "auth.jwt.verify",
    }
    AuthManager.current.configure({
        enabled: true,
        defaultStrategy: "jwt",
        challenge: "bearer",
        strategies: {jwt},
    })
    AuthManager.current.register(createJwtStrategy("jwt", jwt))

    const app = new Application({prefix: "/api"})
    // Contrôleurs livrés par le module…
    compileController(AuthController, app)
    compileController(OrganizationController, app)
    // …et contrôleur applicatif qui réutilise les gardes du module.
    compileController(WorkspaceController, app)

    return {auth, app}
}

async function signIn(app: Application) {
    const email = `ada-${crypto.randomUUID()}@example.com`
    const password = "Password1"

    const signUp = await request(app, "POST", "/api/auth/sign-up", {
        body: {email, password, profile: {displayName: "Ada"}},
    })
    expect(signUp.statusCode).toBe(200)

    const signIn = await request(app, "POST", "/api/auth/sign-in", {
        body: {identifier: email, password},
    })
    expect(signIn.statusCode).toBe(200)
    expect(signIn.body.accessToken).toBeString()
    expect(signIn.body.organizations?.length).toBeGreaterThan(0)

    return {
        token: signIn.body.accessToken as string,
        organizationId: signIn.body.organizations[0].id as string,
    }
}

describe("07 — module @raiton/auth", () => {
    it("expose le health-check public du module", async () => {
        const {app} = setup()
        const reply = await request(app, "GET", "/api/auth/health")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.adapter).toBe("memory")
        expect(reply.body.capabilities).toContain("identity")
    })

    it("refuse une route protégée sans jeton, avec un challenge Bearer", async () => {
        const {app} = setup()
        const reply = await request(app, "GET", "/api/auth/me")

        expect(reply.statusCode).toBe(401)
        expect(reply.body.code).toBe("UNAUTHENTICATED")
        expect(reply.headers.get("www-authenticate")).toContain("Bearer")
    })

    it("inscrit, connecte et expose le profil courant", async () => {
        const {app} = setup()
        const {token} = await signIn(app)

        const me = await request(app, "GET", "/api/auth/me", {token})
        expect(me.statusCode).toBe(200)
        expect(me.body.email).toStartWith("ada-")

        const sessions = await request(app, "GET", "/api/auth/sessions", {token})
        expect(sessions.statusCode).toBe(200)
        expect(sessions.body.length).toBe(1)
        expect(sessions.body[0].current).toBe(true)
    })

    it("résout l'organisation courante et le contexte tenant", async () => {
        const {app} = setup()
        const {token, organizationId} = await signIn(app)

        const current = await request(app, "GET", "/api/organizations/current", {token})
        expect(current.statusCode).toBe(200)
        expect(current.body.id).toBe(organizationId)
        expect(current.body.isFounder).toBe(true)

        const context = await request(app, "GET", "/api/workspace/context", {token})
        expect(context.statusCode).toBe(200)
        expect(context.body.tenant.id).toBe(organizationId)
        expect(context.body.principal.roles).toContain("Admin")
        expect(context.body.permissions).toContain("member:read")
    })

    it("applique les permissions RBAC du module", async () => {
        const {app} = setup()
        const {token} = await signIn(app)

        const members = await request(app, "GET", "/api/workspace/members", {token})
        expect(members.statusCode).toBe(200)
        expect(members.body.allowed).toBe(true)

        const settings = await request(app, "GET", "/api/workspace/settings", {token})
        expect(settings.statusCode).toBe(200)
    })

    it("refuse un tenant dont l'utilisateur n'est pas membre", async () => {
        const {app} = setup()
        const {token} = await signIn(app)

        const reply = await request(app, "GET", "/api/organizations/current", {
            token,
            tenant: "00000000-0000-4000-8000-000000000000",
        })

        expect(reply.statusCode).toBe(403)
        expect(reply.body.code).toBe("AUTH_TENANT_FORBIDDEN")
    })

    it("rejette un access token invalide", async () => {
        const {app} = setup()
        const reply = await request(app, "GET", "/api/auth/me", {token: "token-invalide"})

        expect(reply.statusCode).toBe(401)
        expect(reply.body.code).toBe("UNAUTHENTICATED")
    })
})

import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, AuthManager, RaitonConfig, compileController} from "raiton/core"
import {createJwtStrategy} from "raiton/auth"
import type {AuthStrategyDefinition} from "raiton/types"
import {
    AccessControlController,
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
    compileController(AccessControlController, app)
    // …et contrôleur applicatif qui réutilise les gardes du module.
    compileController(WorkspaceController, app)

    return {auth, app}
}

const PASSWORD = "Password1"

interface Session {
    token: string
    refreshToken: string
    organizationId: string
    userId: string
    email: string
}

async function register(app: Application, email: string, password = PASSWORD) {
    const reply = await request(app, "POST", "/api/auth/sign-up", {
        body: {email, password, profile: {displayName: "Ada"}},
    })
    expect(reply.statusCode).toBe(200)
    return reply
}

async function signInAs(app: Application, email: string, password = PASSWORD): Promise<Session> {
    const reply = await request(app, "POST", "/api/auth/sign-in", {
        body: {identifier: email, password},
    })
    expect(reply.statusCode).toBe(200)
    expect(reply.body.accessToken).toBeString()
    expect(reply.body.refreshToken).toBeString()

    return {
        token: reply.body.accessToken as string,
        refreshToken: reply.body.refreshToken as string,
        organizationId: reply.body.organizations[0].id as string,
        userId: reply.body.user?.id as string,
        email,
    }
}

async function signIn(app: Application): Promise<Session> {
    const email = `ada-${crypto.randomUUID()}@example.com`
    await register(app, email)
    return signInAs(app, email)
}

/**
 * Adds a second identity to the founder organisation with the `Editor` role.
 * The module seeds one default role per organisation; `Editor` can read
 * members (`member:read`) but only reads settings (`setting:read`), which is
 * enough to observe both a passing and a failing `@Can()`.
 */
async function addEditor(app: Application, founder: Session): Promise<Session> {
    const editor = await signIn(app)
    const roles = await request(app, "GET", "/api/access-control/roles", {
        token: founder.token,
        tenant: founder.organizationId,
    })
    expect(roles.statusCode).toBe(200)
    const editorRole = (roles.body as Array<{ id: string; name: string }>)
        .find((role) => role.name === "Editor")
    expect(editorRole).toBeDefined()

    const added = await request(app, "POST", "/api/organizations/current/members", {
        token: founder.token,
        tenant: founder.organizationId,
        body: {userId: editor.userId, roleId: editorRole!.id},
    })
    expect(added.statusCode).toBe(200)
    expect(added.body.isFounder).toBe(false)

    return editor
}

describe("07 — module @raiton/auth", () => {
    it("expose le health-check public du module", async () => {
        const {app} = setup()
        const reply = await request(app, "GET", "/api/auth/health")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.status).toBe("healthy")
        expect(reply.body.adapter).toBe("memory")
        expect(reply.body.capabilities).toEqual([
            "foundation",
            "identity",
            "organizations",
            "access-control",
        ])
        expect(reply.body.checks).toEqual([
            {name: "secret:AUTH_ACCESS_TOKEN_SECRET", status: "pass"},
        ])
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

    it("lit un membre du tenant et renvoie 404 pour un membre inconnu", async () => {
        const {app} = setup()
        const {token, userId} = await signIn(app)

        const member = await request(app, "GET", `/api/workspace/members/${userId}`, {token})
        expect(member.statusCode).toBe(200)
        expect(member.body.userId).toBe(userId)
        expect(member.body.isFounder).toBe(true)

        const missing = await request(app, "GET", "/api/workspace/members/inconnu", {token})
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("MEMBER_NOT_FOUND")
    })

    it("crée une invitation idempotente et valide la cible", async () => {
        const {app} = setup()
        const {token, organizationId} = await signIn(app)
        const target = "invite@example.com"

        const first = await request(app, "POST", "/api/workspace/invitations", {
            token,
            body: {target},
        })
        expect(first.statusCode).toBe(201)
        expect(first.body.data.invitationId).toBeString()

        // A second call rotates the pending token but keeps the same invitation.
        const second = await request(app, "POST", "/api/workspace/invitations", {
            token,
            body: {target},
        })
        expect(second.statusCode).toBe(201)
        expect(second.body.data.invitationId).toBe(first.body.data.invitationId)

        const invitations = await request(app, "GET", "/api/organizations/current/invitations", {token})
        expect(invitations.statusCode).toBe(200)
        expect(invitations.body).toHaveLength(1)
        expect(invitations.body[0].organizationId).toBe(organizationId)
        expect(invitations.body[0].targetIdentifier).toBe(target)

        const invalid = await request(app, "POST", "/api/workspace/invitations", {
            token,
            body: {},
        })
        expect(invalid.statusCode).toBe(400)
        expect(invalid.body.errorCode).toBe("VALIDATION_ERROR")
    })

    it("expose les permissions effectives sans lever d'erreur", async () => {
        const {app} = setup()
        const {token} = await signIn(app)

        const allowed = await request(app, "GET", "/api/workspace/permissions/member/read", {token})
        expect(allowed.statusCode).toBe(200)
        expect(allowed.body).toEqual({permission: "member:read", allowed: true})

        const denied = await request(app, "GET", "/api/workspace/permissions/billing/manage", {token})
        expect(denied.statusCode).toBe(200)
        expect(denied.body).toEqual({permission: "billing:manage", allowed: false})
    })

    it("renvoie un 401 identique pour un mot de passe erroné et un compte inconnu", async () => {
        const {app} = setup()
        const email = "grace@example.com"
        await register(app, email)

        const wrongPassword = await request(app, "POST", "/api/auth/sign-in", {
            body: {identifier: email, password: "WrongPassword1"},
        })
        const unknownAccount = await request(app, "POST", "/api/auth/sign-in", {
            body: {identifier: "personne@example.com", password: "WrongPassword1"},
        })

        // The same code and message prevent account enumeration.
        expect(wrongPassword.statusCode).toBe(401)
        expect(wrongPassword.body.code).toBe("AUTH_INVALID_CREDENTIALS")
        expect(wrongPassword.body.statusCode).toBe(401)
        expect(unknownAccount.statusCode).toBe(401)
        expect(unknownAccount.body.code).toBe("AUTH_INVALID_CREDENTIALS")
        expect(unknownAccount.body.message).toBe(wrongPassword.body.message)
    })

    it("valide le contrat d'inscription avant d'atteindre le module", async () => {
        const {app} = setup()

        const weak = await request(app, "POST", "/api/auth/sign-up", {
            body: {email: "ada@example.com", password: "court"},
        })

        expect(weak.statusCode).toBe(400)
        expect(weak.body.code).toBe("VALIDATION_ERROR")
        expect(weak.body.statusCode).toBe(400)
        expect(weak.body.details).toEqual([{
            path: "password",
            code: "invalid_string",
            message: "Expected string length greater or equal to 8",
        }])
        // No account was created by the rejected call.
        const signIn = await request(app, "POST", "/api/auth/sign-in", {
            body: {identifier: "ada@example.com", password: "court"},
        })
        expect(signIn.statusCode).toBe(401)
    })

    it("refuse un identifiant déjà utilisé avec un 409 stable", async () => {
        const {app} = setup()
        const email = "ada@example.com"
        await register(app, email)

        const duplicate = await request(app, "POST", "/api/auth/sign-up", {
            body: {email, password: PASSWORD},
        })

        expect(duplicate.statusCode).toBe(409)
        expect(duplicate.body.code).toBe("AUTH_IDENTIFIER_CONFLICT")
        expect(duplicate.body.statusCode).toBe(409)
        // The original account still works: the conflict did not overwrite it.
        const session = await signInAs(app, email)
        expect(session.token).toBeString()
    })

    it("fait tourner le refresh token et détecte sa réutilisation", async () => {
        const {app} = setup()
        const session = await signIn(app)

        const rotated = await request(app, "POST", "/api/auth/refresh", {
            body: {refreshToken: session.refreshToken},
        })
        expect(rotated.statusCode).toBe(200)
        expect(rotated.body.accessToken).toBeString()
        expect(rotated.body.refreshToken).not.toBe(session.refreshToken)
        expect(rotated.body.sessionId).toBeString()

        // Replaying a consumed token revokes the whole rotation family.
        const reused = await request(app, "POST", "/api/auth/refresh", {
            body: {refreshToken: session.refreshToken},
        })
        expect(reused.statusCode).toBe(401)
        expect(reused.body.code).toBe("AUTH_REFRESH_REUSED")

        // The freshly rotated token is revoked too, as a consequence.
        const afterReuse = await request(app, "POST", "/api/auth/refresh", {
            body: {refreshToken: rotated.body.refreshToken},
        })
        expect(afterReuse.statusCode).toBe(401)
        expect(afterReuse.body.code).toBe("AUTH_REFRESH_INVALID")

        const me = await request(app, "GET", "/api/auth/me", {token: rotated.body.accessToken})
        expect(me.statusCode).toBe(401)
        expect(me.body.code).toBe("UNAUTHENTICATED")

        const unknown = await request(app, "POST", "/api/auth/refresh", {
            body: {refreshToken: "jeton-inconnu"},
        })
        expect(unknown.statusCode).toBe(401)
        expect(unknown.body.code).toBe("AUTH_REFRESH_INVALID")
    })

    it("déconnecte la session et invalide le jeton d'accès", async () => {
        const {app} = setup()
        const session = await signIn(app)

        const sessionsBefore = await request(app, "GET", "/api/auth/sessions", {token: session.token})
        expect(sessionsBefore.body[0].current).toBe(true)

        const logout = await request(app, "POST", "/api/auth/logout", {token: session.token})
        expect(logout.statusCode).toBe(200)
        expect(logout.body).toEqual({success: true})

        // The JWT is still well-formed, but its session is revoked: fail closed.
        const me = await request(app, "GET", "/api/auth/me", {token: session.token})
        expect(me.statusCode).toBe(401)
        expect(me.body.code).toBe("UNAUTHENTICATED")

        const secondLogout = await request(app, "POST", "/api/auth/logout", {token: session.token})
        expect(secondLogout.statusCode).toBe(401)
        expect(secondLogout.body.code).toBe("UNAUTHENTICATED")
    })

    it("refuse une permission RBAC absente sans révéler l'organisation", async () => {
        const {app} = setup()
        const founder = await signIn(app)
        const editor = await addEditor(app, founder)

        // `member:read` is granted to the Editor role.
        const members = await request(app, "GET", "/api/workspace/members", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(members.statusCode).toBe(200)
        expect(members.body.allowed).toBe(true)

        // `setting:update` is not: the guard stops the handler with a 403.
        const settings = await request(app, "GET", "/api/workspace/settings", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(settings.statusCode).toBe(403)
        expect(settings.body.code).toBe("AUTH_PERMISSION_DENIED")
        expect(settings.body.details).toEqual({permission: "setting:update"})

        const introspection = await request(app, "GET", "/api/workspace/permissions/setting/update", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(introspection.statusCode).toBe(200)
        expect(introspection.body).toEqual({permission: "setting:update", allowed: false})

        // The tenant view carries the role the module resolved for that tenant.
        const context = await request(app, "GET", "/api/workspace/context", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(context.statusCode).toBe(200)
        expect(context.body.tenant.role).toBe("Editor")
        expect(context.body.tenant.isFounder).toBe(false)
        expect(context.body.permissions).toContain("member:read")
        expect(context.body.permissions).not.toContain("setting:update")
    })

    it("retire un membre, protège le fondateur et ne fuit pas les inconnus", async () => {
        const {app} = setup()
        const founder = await signIn(app)
        const editor = await addEditor(app, founder)

        const removed = await request(app, "DELETE", `/api/workspace/members/${editor.userId}`, {
            token: founder.token,
            tenant: founder.organizationId,
        })
        expect(removed.statusCode).toBe(200)
        expect(removed.body).toEqual({removed: true, memberId: editor.userId})

        // The removed member no longer holds any role in the tenant, so the
        // `@Can("member", "read")` guard refuses first with the stable
        // permission code (the guard runs before the membership check).
        const afterRemoval = await request(app, "GET", "/api/workspace/members", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(afterRemoval.statusCode).toBe(403)
        expect(afterRemoval.body.code).toBe("AUTH_PERMISSION_DENIED")
        expect(afterRemoval.body.details).toEqual({permission: "member:read"})

        // A route without `@Can` reaches the tenant guard and reports the
        // missing membership with a different, equally stable code.
        const contextAfterRemoval = await request(app, "GET", "/api/workspace/context", {
            token: editor.token,
            tenant: founder.organizationId,
        })
        expect(contextAfterRemoval.statusCode).toBe(403)
        expect(contextAfterRemoval.body.code).toBe("AUTH_TENANT_FORBIDDEN")

        // Deleting twice is a stable application-level 404.
        const twice = await request(app, "DELETE", `/api/workspace/members/${editor.userId}`, {
            token: founder.token,
            tenant: founder.organizationId,
        })
        expect(twice.statusCode).toBe(404)
        expect(twice.body.errorCode).toBe("MEMBER_NOT_FOUND")

        // The module invariant survives the wrapping: the founder is protected.
        const founderRemoval = await request(app, "DELETE", `/api/workspace/members/${founder.userId}`, {
            token: founder.token,
            tenant: founder.organizationId,
        })
        expect(founderRemoval.statusCode).toBe(403)
        expect(founderRemoval.body.errorCode).toBe("AUTH_MEMBERSHIP_REQUIRED")

        const unknown = await request(app, "DELETE", "/api/workspace/members/inconnu", {
            token: founder.token,
            tenant: founder.organizationId,
        })
        expect(unknown.statusCode).toBe(404)
        expect(unknown.body.errorCode).toBe("MEMBER_NOT_FOUND")
    })

    it("renvoie les enveloppes du framework pour les routes inconnues", async () => {
        const {app} = setup()

        const missing = await request(app, "GET", "/api/inconnu")

        expect(missing.statusCode).toBe(404)
        expect(missing.body).toMatchObject({
            error: true,
            schemaVersion: "1.0.0",
            code: "NOT_FOUND",
            statusCode: 404,
        })

        const wrongMethod = await request(app, "GET", "/api/auth/sign-in")
        expect(wrongMethod.statusCode).toBe(405)
        expect(wrongMethod.body.code).toBe("METHOD_NOT_ALLOWED")
        expect(wrongMethod.body.allowed).toEqual(["POST"])
    })
})

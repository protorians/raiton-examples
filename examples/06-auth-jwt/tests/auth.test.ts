import "reflect-metadata"
import {beforeAll, describe, expect, it} from "bun:test"
import {createHmac} from "node:crypto"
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

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url")
}

/**
 * Signs a token with overridable claims so the test can break exactly one
 * verification step (signature, issuer, audience, algorithm) at a time.
 */
function signRaw(
    overrides: Record<string, unknown> = {},
    options: {secret?: string; alg?: string} = {},
): string {
    const now = Math.floor(Date.now() / 1000)
    const header = encode({alg: options.alg ?? "HS256", typ: "JWT"})
    const payload = encode({
        sub: "user_raw",
        roles: [],
        scopes: [],
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: now,
        exp: now + 3600,
        ...overrides,
    })
    const signature = createHmac("sha256", options.secret ?? SECRET)
        .update(`${header}.${payload}`)
        .digest("base64url")

    return `${header}.${payload}.${signature}`
}

/** Assertions communes aux refus `401` du plugin d'authentification. */
function expectUnauthenticated(reply: MockReply, message: string) {
    expect(reply.statusCode).toBe(401)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        code: "UNAUTHENTICATED",
        statusCode: 401,
        message,
    })
    expect(reply.body.docsUrl).toEndWith("/docs/user-guide/recipes/authentication.md")
    expect(reply.headers.get("www-authenticate")).toBe('Bearer realm="raiton"')
}

/** Assertions communes aux refus `403` (jeton valide, droits insuffisants). */
function expectForbidden(reply: MockReply) {
    expect(reply.statusCode).toBe(403)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Insufficient permissions",
    })
    expect(reply.headers.get("www-authenticate")).toBeNull()
}

describe("06 — auth JWT", () => {
    describe("routes publiques et optionnelles", () => {
        it("laisse passer une route publique sans token", async () => {
            const app = createApp()

            const reply = await request(app, "/api/auth/public")
            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({message: "Cette route ne demande aucun token"})
            expect(reply.headers.get("www-authenticate")).toBeNull()

            // `@Public()` disables authentication entirely: the token is
            // never parsed, so an invalid one cannot fail the request.
            const withBadToken = await request(app, "/api/auth/public", "token-invalide")
            expect(withBadToken.statusCode).toBe(200)
        })

        it("autorise l'anonymat sur la route optionnelle", async () => {
            const app = createApp()

            const anonymous = await request(app, "/api/auth/optional")
            expect(anonymous.statusCode).toBe(200)
            expect(anonymous.body).toEqual({authenticated: false, user: null})

            const authenticated = await request(app, "/api/auth/optional", memberToken())
            expect(authenticated.statusCode).toBe(200)
            expect(authenticated.body).toEqual({
                authenticated: true,
                user: {id: "user_member", strategy: "jwt", roles: ["member"], scopes: []},
            })

            // Optional only relaxes the *missing* credential case: a present
            // but malformed token is still rejected.
            const malformed = await request(app, "/api/auth/optional", "token-invalide")
            expectUnauthenticated(malformed, "Malformed credentials")
        })
    })

    describe("vérification du jeton", () => {
        it("renvoie 401 sans token et un challenge Bearer exact", async () => {
            const reply = await request(createApp(), "/api/auth/me")

            expectUnauthenticated(reply, "Authentication required")
        })

        it("expose le principal authentifié avec ses rôles et scopes", async () => {
            const app = createApp()

            const member = await request(app, "/api/auth/me", memberToken())
            expect(member.statusCode).toBe(200)
            expect(member.body).toEqual({
                id: "user_member",
                strategy: "jwt",
                roles: ["member"],
                scopes: [],
            })

            const admin = await request(app, "/api/auth/me", adminToken())
            expect(admin.body).toEqual({
                id: "user_admin",
                strategy: "jwt",
                roles: ["admin"],
                scopes: ["reports:read"],
            })

            const raw = await request(app, "/api/auth/me", signRaw({
                sub: "user_raw",
                roles: ["auditor", "admin"],
                scopes: ["reports:read", "reports:write"],
            }))
            expect(raw.body.roles).toEqual(["auditor", "admin"])
            expect(raw.body.scopes).toEqual(["reports:read", "reports:write"])
        })

        it("rejette un jeton expiré avec un message dédié", async () => {
            const reply = await request(createApp(), "/api/auth/me", signDemoToken({ttlSec: -10}))

            expectUnauthenticated(reply, "Credentials expired")
        })

        it("rejette un jeton malformé", async () => {
            const app = createApp()

            // Three segments are not enough: each one must also decode and the
            // signature must be valid.
            for (const token of ["token-invalide", "a.b", "a.b.c", "..."]) {
                const reply = await request(app, "/api/auth/me", token)
                expectUnauthenticated(reply, "Malformed credentials")
            }
        })

        it("rejette une signature, un émetteur ou une audience incorrects", async () => {
            const app = createApp()

            const cases = [
                ["mauvaise signature", signRaw({}, {secret: "autre-secret"})],
                ["mauvais émetteur", signRaw({iss: "autre-issuer"})],
                ["mauvaise audience", signRaw({aud: "autre-audience"})],
                ["mauvais algorithme", signRaw({}, {alg: "none"})],
            ] as const

            for (const [, token] of cases) {
                const reply = await request(app, "/api/auth/me", token)
                expectUnauthenticated(reply, "Invalid credentials")
            }
        })
    })

    describe("politiques d'accès", () => {
        it("applique les rôles avec une correspondance exacte", async () => {
            const app = createApp()

            const memberAdmin = await request(app, "/api/auth/admin", memberToken())
            expectForbidden(memberAdmin)

            // Role names are case-sensitive and compared verbatim.
            const upperAdmin = await request(app, "/api/auth/admin", signDemoToken({roles: ["Admin"]}))
            expectForbidden(upperAdmin)

            const admin = await request(app, "/api/auth/admin", adminToken())
            expect(admin.statusCode).toBe(200)
            expect(admin.body).toEqual({
                message: "Réservé aux administrateurs",
                user: {id: "user_admin", strategy: "jwt", roles: ["admin"], scopes: ["reports:read"]},
            })
        })

        it("applique les scopes avec une correspondance exacte", async () => {
            const app = createApp()

            const memberReports = await request(app, "/api/auth/reports", memberToken())
            expectForbidden(memberReports)

            // `reports:read:all` is not `reports:read`: no prefix matching.
            const suffixed = await request(app, "/api/auth/reports", signDemoToken({
                scopes: ["reports:read:all"],
            }))
            expectForbidden(suffixed)

            // A single space-separated string is one scope, not two.
            const unsplit = await request(app, "/api/auth/reports", signDemoToken({
                scopes: ["reports:read other"],
            }))
            expectForbidden(unsplit)

            const adminReports = await request(app, "/api/auth/reports", adminToken())
            expect(adminReports.statusCode).toBe(200)
            expect(adminReports.body.message).toBe("Rapports accessibles")
            expect(adminReports.body.user.scopes).toEqual(["reports:read"])
        })

        it("accumule rôles et scopes sur /audit (ET logique)", async () => {
            const app = createApp()

            // `admin` alone is rejected even with the right scope.
            const adminOnly = await request(app, "/api/auth/audit", signDemoToken({
                roles: ["admin"],
                scopes: ["reports:read"],
            }))
            expectForbidden(adminOnly)

            // Both roles without the scope are rejected too.
            const noScope = await request(app, "/api/auth/audit", signDemoToken({
                roles: ["admin", "auditor"],
            }))
            expectForbidden(noScope)

            const auditorOnly = await request(app, "/api/auth/audit", signDemoToken({
                roles: ["auditor"],
                scopes: ["reports:read"],
            }))
            expectForbidden(auditorOnly)

            const full = await request(app, "/api/auth/audit", signDemoToken({
                sub: "user_audit",
                roles: ["auditor", "admin"],
                scopes: ["reports:read"],
            }))
            expect(full.statusCode).toBe(200)
            expect(full.body.message).toBe("Journal d'audit accessible")
            expect(full.body.user.roles).toEqual(["auditor", "admin"])
        })

        it("réserve le 403 aux jetons valides mais insuffisants", async () => {
            const app = createApp()

            // A token without roles or scopes is authentic but powerless.
            const bare = await request(app, "/api/auth/admin", signDemoToken({sub: "user_bare"}))
            expectForbidden(bare)

            const me = await request(app, "/api/auth/me", signDemoToken({sub: "user_bare"}))
            expect(me.statusCode).toBe(200)
            expect(me.body.roles).toEqual([])
            expect(me.body.scopes).toEqual([])

            // The challenge header is only sent with `401`.
            const anonymous = await request(app, "/api/auth/admin")
            expect(anonymous.statusCode).toBe(401)
            expect(anonymous.headers.get("www-authenticate")).toBe('Bearer realm="raiton"')
        })
    })

    describe("claims vérifiés", () => {
        it("expose une vue curatée des claims sur /claims", async () => {
            const app = createApp()
            const token = signDemoToken({sub: "user_claims", roles: ["member"]})

            const reply = await request(app, "/api/auth/claims", token)

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                id: "user_claims",
                issuer: JWT_ISSUER,
                audience: JWT_AUDIENCE,
                issuedAt: expect.any(Number),
                expiresAt: expect.any(Number),
            })
            expect(reply.body.expiresAt).toBeGreaterThan(reply.body.issuedAt)

            // The raw token and the signature are never exposed.
            expect(Object.keys(reply.body).sort()).toEqual([
                "audience",
                "expiresAt",
                "id",
                "issuedAt",
                "issuer",
            ])
        })

        it("refuse un jeton dont les claims sont expirés même s'ils sont lisibles", async () => {
            const app = createApp()

            // Correct signature, correct issuer/audience, only `exp` is past.
            const expired = await request(app, "/api/auth/claims", signRaw({
                iat: Math.floor(Date.now() / 1000) - 7200,
                exp: Math.floor(Date.now() / 1000) - 3600,
            }))
            expectUnauthenticated(expired, "Credentials expired")
        })
    })
})

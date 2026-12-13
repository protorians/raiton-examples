import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import path from "node:path"
import {
    Application,
    ArtifactRegistry,
    BridgeLoader,
    compileController,
    RaitonConfig,
} from "raiton/core"
import {AdminController} from "../source/controllers/admin.controller.ts"
import {PublicController} from "../source/controllers/public.controller.ts"

const projectRoot = path.resolve(import.meta.dir, "..")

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

/**
 * Monte la même pile que le runtime : le bridge local d'abord (middleware
 * global `requestContext`), puis les contrôleurs découverts par suffixe.
 */
async function createApp() {
    await RaitonConfig.sync(projectRoot, {force: true})
    await BridgeLoader.load({workdir: projectRoot, development: true})

    const app = new Application({prefix: "/api"})
    await BridgeLoader.mountHooks(app)
    compileController(PublicController, app)
    compileController(AdminController, app)
    await BridgeLoader.mount(app)
    return app
}

afterEach(async () => {
    await BridgeLoader.reset()
    ArtifactRegistry.clear()
    RaitonConfig.reset()
})

async function request(
    app: Application,
    method: string,
    url: string,
    headers: Record<string, string> = {},
) {
    const reply = new MockReply()
    await app.handle({method, url, headers: new Headers(headers)}, reply as any)
    return reply
}

/** Les deux en-têtes posés par le middleware global, quel que soit le statut. */
function expectObservabilityHeaders(reply: MockReply) {
    expect(reply.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9._:+\/-]{1,128}$/)
    expect(reply.headers.get("x-response-time")).toMatch(/^\d+ms$/)
}

/** Enveloppe `HttpException` : `errorCode` est le code applicatif. */
function expectFailure(reply: MockReply, statusCode: number, errorCode: string) {
    expect(reply.statusCode).toBe(statusCode)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        statusCode,
        errorCode,
        code: errorCode,
    })
    expectObservabilityHeaders(reply)
}

describe("05 — middleware & guards", () => {
    describe("contexte de requête (middleware global)", () => {
        it("ajoute un identifiant et un temps de réponse aux routes publiques", async () => {
            const reply = await request(await createApp(), "GET", "/api/public")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({message: "Accessible sans authentification"})
            expectObservabilityHeaders(reply)
        })

        it("réutilise un x-request-id client valide", async () => {
            const app = await createApp()

            const trace = await request(app, "GET", "/api/public", {
                "x-request-id": "trace-123",
            })
            expect(trace.headers.get("x-request-id")).toBe("trace-123")

            // The allowed character set covers dots, underscores, colons,
            // plus signs, slashes and dashes.
            const complex = await request(app, "GET", "/api/public", {
                "x-request-id": "A.b_c:d+e/f-1",
            })
            expect(complex.headers.get("x-request-id")).toBe("A.b_c:d+e/f-1")
        })

        it("remplace un x-request-id client invalide", async () => {
            const app = await createApp()

            // Spaces are outside the accepted character set.
            const spaced = await request(app, "GET", "/api/public", {
                "x-request-id": "bad id!",
            })
            expect(spaced.headers.get("x-request-id")).not.toBe("bad id!")
            expectObservabilityHeaders(spaced)

            // The identifier is capped at 128 characters.
            const long = await request(app, "GET", "/api/public", {
                "x-request-id": "x".repeat(129),
            })
            expect(long.headers.get("x-request-id")).not.toBe("x".repeat(129))
            expectObservabilityHeaders(long)
        })

        it("génère un identifiant différent pour chaque requête", async () => {
            const app = await createApp()

            const first = await request(app, "GET", "/api/public")
            const second = await request(app, "GET", "/api/public")

            expect(first.headers.get("x-request-id"))
                .not.toBe(second.headers.get("x-request-id"))
        })

        it("écrit les en-têtes même quand un middleware ou un guard refuse", async () => {
            const app = await createApp()

            const unauthenticated = await request(app, "GET", "/api/public/protected")
            expectFailure(unauthenticated, 401, "UNAUTHORIZED")

            const forbidden = await request(app, "GET", "/api/admin/dashboard", {
                authorization: "Bearer demo",
            })
            expectFailure(forbidden, 403, "FORBIDDEN")

            const notFound = await request(app, "GET", "/api/inconnu")
            expect(notFound.statusCode).toBe(404)
            expect(notFound.body.code).toBe("NOT_FOUND")
            expectObservabilityHeaders(notFound)

            const notAllowed = await request(app, "POST", "/api/public")
            expect(notAllowed.statusCode).toBe(405)
            expect(notAllowed.body.code).toBe("METHOD_NOT_ALLOWED")
            expectObservabilityHeaders(notAllowed)
        })
    })

    describe("middleware d'authentification", () => {
        it("refuse une route protégée sans en-tête Authorization", async () => {
            const reply = await request(await createApp(), "GET", "/api/admin/profile")

            expectFailure(reply, 401, "UNAUTHORIZED")
            expect(reply.body.message).toBe("Authentification requise")
            expect(reply.body.docsUrl).toStartWith("https://protorians.github.io/raiton.docs/en/docs/6.x/")
        })

        it("refuse un schéma inconnu ou un jeton vide", async () => {
            const app = await createApp()

            for (const authorization of [
                "Basic demo",
                "bearer demo", // scheme comparison is case-sensitive
                "Bearer", // no space, no token
                "Bearer ", // empty token
                "Bearer    ", // still empty after trimming
            ]) {
                const reply = await request(app, "GET", "/api/public/protected", {authorization})
                expectFailure(reply, 401, "UNAUTHORIZED")
                expect(reply.body.message).toBe("Authentification requise")
            }
        })

        it("refuse un jeton inconnu avec un code distinct", async () => {
            const reply = await request(await createApp(), "GET", "/api/public/protected", {
                authorization: "Bearer nope",
            })

            expectFailure(reply, 401, "INVALID_TOKEN")
            expect(reply.body.message).toBe("Jeton de démonstration invalide")
        })

        it("accepte le jeton de démonstration et normalise les espaces", async () => {
            const app = await createApp()

            const exact = await request(app, "GET", "/api/public/protected", {
                authorization: "Bearer demo",
            })
            expect(exact.statusCode).toBe(200)
            expect(exact.body).toEqual({
                message: "Protégé par un middleware de route",
                user: {id: "user_demo", role: "member"},
            })

            const padded = await request(app, "GET", "/api/public/protected", {
                authorization: "Bearer  demo  ",
            })
            expect(padded.statusCode).toBe(200)
        })

        it("applique un middleware de méthode à une seule route", async () => {
            const app = await createApp()

            // `/public` stays open, even with a bogus Authorization header.
            const open = await request(app, "GET", "/api/public", {
                authorization: "Bearer nope",
            })
            expect(open.statusCode).toBe(200)

            const refused = await request(app, "GET", "/api/public/protected")
            expect(refused.statusCode).toBe(401)

            // The class-level middleware of `AdminController` does not leak
            // into the public controller.
            const accepted = await request(app, "GET", "/api/public/protected", {
                authorization: "Bearer demo",
            })
            expect(accepted.statusCode).toBe(200)
            expect(accepted.body.user.role).toBe("member")
        })
    })

    describe("guards", () => {
        it("réserve le dashboard aux administrateurs", async () => {
            const app = await createApp()

            const member = await request(app, "GET", "/api/admin/dashboard", {
                authorization: "Bearer demo",
            })
            expectFailure(member, 403, "FORBIDDEN")
            expect(member.body.message).toBe("Accès réservé aux administrateurs")

            const admin = await request(app, "GET", "/api/admin/dashboard", {
                authorization: "Bearer demo",
                "x-user-role": "admin",
            })
            expect(admin.statusCode).toBe(200)
            expect(admin.body).toEqual({
                message: "Bienvenue dans le tableau de bord",
                user: {id: "user_demo", role: "admin"},
            })
            expectObservabilityHeaders(admin)
        })

        it("traite x-user-role comme une liste blanche stricte", async () => {
            const app = await createApp()

            for (const headerValue of ["Admin", "ADMIN", "administrator", ""]) {
                const reply = await request(app, "GET", "/api/admin/profile", {
                    authorization: "Bearer demo",
                    "x-user-role": headerValue,
                })
                expect(reply.statusCode).toBe(200)
                expect(reply.body.user.role).toBe("member")
            }

            const admin = await request(app, "GET", "/api/admin/profile", {
                authorization: "Bearer demo",
                "x-user-role": "admin",
            })
            expect(admin.body.user.role).toBe("admin")
        })

        it("exécute le middleware d'authentification avant le guard", async () => {
            const app = await createApp()

            // A forged role does not bypass authentication.
            const anonymous = await request(app, "GET", "/api/admin/dashboard", {
                "x-user-role": "admin",
            })
            expectFailure(anonymous, 401, "UNAUTHORIZED")

            const invalid = await request(app, "GET", "/api/admin/dashboard", {
                authorization: "Bearer nope",
                "x-user-role": "admin",
            })
            expectFailure(invalid, 401, "INVALID_TOKEN")
        })
    })
})

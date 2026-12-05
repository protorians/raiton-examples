import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {validateContract} from "raiton/contracts"
import {openApiPlugin} from "raiton/framework"
import {UsersController} from "../source/controllers/users.controller.ts"
import {
    CreateUserSchema,
    ReplaceUserSchema,
} from "../source/users/user.contract.ts"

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

/** Application without the documentation plugin, for pure contract tests. */
function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(UsersController, app)
    return app
}

/** Same application, plus the OpenAPI routes registered in `main.ts`. */
function createDocumentedApp() {
    const app = createApp()
    app.register(openApiPlugin({
        route: "/docs",
        endpoint: "/docs/json",
        title: "Raiton Examples — Validation & contrats",
        version: "0.1.0",
    }))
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

async function createMember(app: Application) {
    const created = await request(app, "POST", "/api/users", {
        email: "grace@example.com",
        name: "Grace Hopper",
        age: 30,
    })
    return created.body.data
}

async function seedUser(app: Application) {
    const list = await request(app, "GET", "/api/users")
    return list.body[0]
}

/** Asserts the standard `VALIDATION_ERROR` envelope and returns its details. */
function expectValidation(reply: MockReply) {
    expect(reply.statusCode).toBe(400)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        code: "VALIDATION_ERROR",
        statusCode: 400,
        message: "Invalid request",
    })
    expect(reply.body.hint).toBe("The handler was not executed. Fix the listed fields and retry.")
    expect(reply.body.details).toBeArray()
    return reply.body.details as Array<{path: string; code: string; message: string}>
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("04 — validation & contrats", () => {
    describe("création", () => {
        it("valide une entrée et renvoie la ressource créée", async () => {
            const app = createApp()

            const created = await request(app, "POST", "/api/users", {
                email: "grace@example.com",
                name: "Grace Hopper",
                age: 30,
            })

            expect(created.statusCode).toBe(201)
            expect(created.body.statusCode).toBe(201)
            expect(created.body.data.id).toMatch(UUID_PATTERN)
            expect(created.body.data.email).toBe("grace@example.com")
            expect(created.body.data.name).toBe("Grace Hopper")
            expect(created.body.data.role).toBe("member")
            expect(created.body.data.createdAt).toEndWith("Z")

            // `age` is accepted by the input contract but is not part of the
            // stored `User` shape.
            expect(Object.keys(created.body.data).sort()).toEqual(
                ["createdAt", "email", "id", "name", "role"],
            )

            const list = await request(app, "GET", "/api/users")
            expect(list.body).toHaveLength(2)
            expect(list.body[1]).toEqual(created.body.data)
        })

        it("applique les bornes du contrat d'âge", async () => {
            const app = createApp()
            const payload = {email: "bob@example.com", name: "Bob"}

            const tooYoung = await request(app, "POST", "/api/users", {...payload, age: 17})
            const young = expectValidation(tooYoung)
            expect(young).toEqual([{
                path: "age",
                code: "invalid_number",
                message: "Expected integer to be greater or equal to 18",
            }])

            // 18 is the inclusive lower bound.
            const adult = await request(app, "POST", "/api/users", {...payload, age: 18})
            expect(adult.statusCode).toBe(201)

            const older = await request(app, "POST", "/api/users", {...payload, age: 200})
            expect(older.statusCode).toBe(201)

            // Query strings may look like numbers; JSON bodies may not.
            const text = await request(app, "POST", "/api/users", {...payload, age: "30"})
            expect(expectValidation(text)[0]).toEqual({
                path: "age",
                code: "invalid_number",
                message: "Expected integer",
            })
        })

        it("applique les bornes du contrat de nom", async () => {
            const app = createApp()
            const payload = {email: "bob@example.com"}

            const one = await request(app, "POST", "/api/users", {...payload, name: "B"})
            expect(expectValidation(one)[0].path).toBe("name")

            const two = await request(app, "POST", "/api/users", {...payload, name: "Bo"})
            expect(two.statusCode).toBe(201)

            const eighty = await request(app, "POST", "/api/users", {...payload, name: "x".repeat(80)})
            expect(eighty.statusCode).toBe(201)

            const eightyOne = await request(app, "POST", "/api/users", {...payload, name: "x".repeat(81)})
            expect(expectValidation(eightyOne)[0]).toEqual({
                path: "name",
                code: "invalid_string",
                message: "Expected string length less or equal to 80",
            })
        })

        it("refuse les champs requis manquants sans exécuter le handler", async () => {
            const app = createApp()

            const missing = await request(app, "POST", "/api/users", {})
            const details = expectValidation(missing)

            // One `Expected required property` and one `Expected string`
            // issue per missing field, in contract declaration order.
            expect(details.filter((issue) => issue.path === "email")).toHaveLength(2)
            expect(details.filter((issue) => issue.path === "name")).toHaveLength(2)
            expect(details[0].message).toBe("Expected required property")

            const list = await request(app, "GET", "/api/users")
            expect(list.body).toHaveLength(1)
        })
    })

    describe("lecture et query", () => {
        it("filtre par rôle, texte et email", async () => {
            const app = createApp()
            const member = await createMember(app)

            const members = await request(app, "GET", "/api/users?role=member")
            expect(members.statusCode).toBe(200)
            expect(members.body).toHaveLength(1)
            expect(members.body[0].id).toBe(member.id)

            const admins = await request(app, "GET", "/api/users?role=admin")
            expect(admins.body).toHaveLength(1)
            expect(admins.body[0].name).toBe("Ada Lovelace")

            const searched = await request(app, "GET", "/api/users?q=ada")
            expect(searched.body).toHaveLength(1)
            expect(searched.body[0].name).toBe("Ada Lovelace")

            // `q` matches names and addresses, case-insensitively.
            const byNameText = await request(app, "GET", "/api/users?q=HOPPER")
            expect(byNameText.body).toHaveLength(1)
            expect(byNameText.body[0].id).toBe(member.id)

            const byEmailText = await request(app, "GET", "/api/users?q=GRACE%40EXAMPLE")
            expect(byEmailText.body).toHaveLength(1)
            expect(byEmailText.body[0].id).toBe(member.id)

            // `email` is an exact, case-insensitive match.
            const exact = await request(app, "GET", "/api/users?email=ADA%40EXAMPLE.COM")
            expect(exact.body).toHaveLength(1)
            expect(exact.body[0].email).toBe("ada@example.com")

            const unknown = await request(app, "GET", "/api/users?email=unknown%40example.com")
            expect(unknown.statusCode).toBe(200)
            expect(unknown.body).toEqual([])

            const combined = await request(app, "GET", "/api/users?role=admin&q=grace")
            expect(combined.body).toEqual([])
        })

        it("valide les bornes de q et les valeurs de rôle", async () => {
            const app = createApp()

            const empty = await request(app, "GET", "/api/users?q=")
            expect(expectValidation(empty)[0].path).toBe("query.q")

            // `q` accepts 1..40 characters.
            const forty = await request(app, "GET", `/api/users?q=${"x".repeat(40)}`)
            expect(forty.statusCode).toBe(200)
            expect(forty.body).toEqual([])

            const fortyOne = await request(app, "GET", `/api/users?q=${"x".repeat(41)}`)
            expect(expectValidation(fortyOne)[0]).toEqual({
                path: "query.q",
                code: "invalid_string",
                message: "Expected string length less or equal to 40",
            })

            const unknownRole = await request(app, "GET", "/api/users?role=root")
            expect(expectValidation(unknownRole)[0].path).toBe("query.role")

            // The union is case-sensitive: `ADMIN` is not `admin`.
            const upperRole = await request(app, "GET", "/api/users?role=ADMIN")
            expect(expectValidation(upperRole)[0].path).toBe("query.role")
        })

        it("rejette un email de query malformé", async () => {
            const reply = await request(createApp(), "GET", "/api/users?email=nope")

            const details = expectValidation(reply)
            expect(details).toEqual([{
                path: "query.email",
                code: "invalid_format",
                message: "Expected string to match 'email' format",
            }])
            expect(reply.body.docsUrl).toEndWith("/docs/user-guide/recipes/contracts.md")
        })

        it("préfixe les erreurs des paramètres composites", async () => {
            const app = createApp()

            for (const [method, url] of [
                ["GET", "/api/users/pas-un-uuid"],
                ["DELETE", "/api/users/pas-un-uuid"],
            ] as const) {
                const reply = await request(app, method, url)
                const details = expectValidation(reply)
                expect(details[0].path).toBe("params.id")
                expect(details[0].code).toBe("invalid_format")
            }

            // `PATCH` also validates its body, so the params issue is merged
            // with the body issues instead of being reported alone.
            const patched = await request(app, "PATCH", "/api/users/pas-un-uuid", {name: "Ada Byron"})
            const details = expectValidation(patched)
            expect(details.map((issue) => issue.path)).toEqual(["params.id"])
        })
    })

    describe("mises à jour", () => {
        it("met à jour avec un contrat partiel et conserve les autres champs", async () => {
            const app = createApp()
            const original = await seedUser(app)

            const updated = await request(app, "PATCH", `/api/users/${original.id}`, {
                name: "Ada Byron",
            })

            expect(updated.statusCode).toBe(200)
            expect(updated.body).toEqual({...original, name: "Ada Byron"})

            const emailOnly = await request(app, "PATCH", `/api/users/${original.id}`, {
                email: "byron@example.com",
            })
            expect(emailOnly.body.email).toBe("byron@example.com")
            expect(emailOnly.body.name).toBe("Ada Byron")

            const read = await request(app, "GET", `/api/users/${original.id}`)
            expect(read.body).toEqual(emailOnly.body)
        })

        it("accepte un PATCH vide ou inconnu sans rien modifier", async () => {
            const app = createApp()
            const original = await seedUser(app)

            // Every `UpdateUserSchema` field is optional, so an empty patch is
            // a valid no-op rather than a `400`.
            const empty = await request(app, "PATCH", `/api/users/${original.id}`, {})
            expect(empty.statusCode).toBe(200)
            expect(empty.body).toEqual(original)

            // `additionalProperties` is only disabled on the replacement
            // contract, so unknown keys are validated away silently here.
            const unknown = await request(app, "PATCH", `/api/users/${original.id}`, {isAdmin: true})
            expect(unknown.statusCode).toBe(200)
            expect(unknown.body).toEqual(original)
            expect(unknown.body.isAdmin).toBeUndefined()
        })

        it("rejette un PATCH invalide sans écrire", async () => {
            const app = createApp()
            const original = await seedUser(app)

            const badEmail = await request(app, "PATCH", `/api/users/${original.id}`, {
                email: "pas-un-email",
            })
            expect(expectValidation(badEmail)[0].path).toBe("body.email")

            const shortName = await request(app, "PATCH", `/api/users/${original.id}`, {name: "A"})
            expect(expectValidation(shortName)[0].path).toBe("body.name")

            // `null` is not a missing optional field: it fails validation.
            const nullName = await request(app, "PATCH", `/api/users/${original.id}`, {name: null})
            expect(expectValidation(nullName)[0].path).toBe("body.name")

            const read = await request(app, "GET", `/api/users/${original.id}`)
            expect(read.body).toEqual(original)
        })

        it("remplace avec un contrat strict qui refuse les champs inconnus", async () => {
            const app = createApp()
            const member = await createMember(app)

            const replaced = await request(app, "PUT", `/api/users/${member.id}`, {
                email: "hopper@example.com",
                name: "Grace M. Hopper",
            })
            expect(replaced.statusCode).toBe(200)
            expect(replaced.body).toEqual({
                id: member.id,
                email: "hopper@example.com",
                name: "Grace M. Hopper",
                role: "member",
                createdAt: member.createdAt,
            })

            const partial = await request(app, "PUT", `/api/users/${member.id}`, {
                email: "hopper@example.com",
            })
            expect(expectValidation(partial).some((issue) => issue.path === "body.name")).toBe(true)

            const extra = await request(app, "PUT", `/api/users/${member.id}`, {
                email: "hopper@example.com",
                name: "Grace M. Hopper",
                isAdmin: true,
            })
            expect(expectValidation(extra)).toEqual([{
                path: "body.isAdmin",
                code: "invalid_object",
                message: "Unexpected property",
            }])
        })
    })

    describe("promotion et suppression", () => {
        it("promeut un membre une seule fois", async () => {
            const app = createApp()
            const member = await createMember(app)

            const promoted = await request(app, "POST", `/api/users/${member.id}/promote`)
            expect(promoted.statusCode).toBe(200)
            expect(promoted.body).toEqual({...member, role: "admin"})

            const read = await request(app, "GET", `/api/users/${member.id}`)
            expect(read.body.role).toBe("admin")

            const again = await request(app, "POST", `/api/users/${member.id}/promote`)
            expect(again.statusCode).toBe(409)
            expect(again.body.errorCode).toBe("ALREADY_ADMIN")
            expect(again.body.message).toBe("L'utilisateur est déjà administrateur")

            // The seeded admin is born promoted: the conflict does not need a
            // prior promotion.
            const seeded = await seedUser(app)
            const seededAgain = await request(app, "POST", `/api/users/${seeded.id}/promote`)
            expect(seededAgain.statusCode).toBe(409)

            const unknown = await request(app, "POST", `/api/users/${crypto.randomUUID()}/promote`)
            expect(unknown.statusCode).toBe(404)
            expect(unknown.body.errorCode).toBe("USER_NOT_FOUND")
            expect(unknown.body.message).toBe("Utilisateur introuvable")
        })

        it("distingue un UUID invalide d'un UUID inconnu à la suppression", async () => {
            const app = createApp()
            const member = await createMember(app)

            const malformed = await request(app, "DELETE", "/api/users/pas-un-uuid")
            expect(expectValidation(malformed)[0].path).toBe("params.id")

            const unknown = await request(app, "DELETE", `/api/users/${crypto.randomUUID()}`)
            expect(unknown.statusCode).toBe(404)
            expect(unknown.body.errorCode).toBe("USER_NOT_FOUND")

            const removed = await request(app, "DELETE", `/api/users/${member.id}`)
            expect(removed.statusCode).toBe(204)

            const gone = await request(app, "GET", `/api/users/${member.id}`)
            expect(gone.statusCode).toBe(404)

            const again = await request(app, "DELETE", `/api/users/${member.id}`)
            expect(again.statusCode).toBe(404)
        })
    })

    describe("contrats hors HTTP et OpenAPI", () => {
        it("expose les contrats hors HTTP pour les tests et les outils", async () => {
            const valid = await validateContract(CreateUserSchema, {
                email: "grace@example.com",
                name: "Grace",
                age: 30,
            })
            expect(valid.success).toBe(true)
            expect(valid.issues).toEqual([])
            expect(valid.value).toEqual({email: "grace@example.com", name: "Grace", age: 30})

            const invalid = await validateContract(CreateUserSchema, {
                email: "invalide",
                name: "A",
            })
            expect(invalid.success).toBe(false)
            expect(invalid.value).toBeUndefined()
            expect(invalid.issues.map((issue) => issue.path)).toEqual(["email", "name"])
            expect(invalid.issues[0]).toMatchObject({
                code: "invalid_format",
                expected: "format:email",
                received: "invalide",
            })

            const strict = await validateContract(ReplaceUserSchema, {
                email: "grace@example.com",
                name: "Grace Hopper",
                isAdmin: true,
            })
            expect(strict.success).toBe(false)
            expect(strict.issues[0].path).toBe("isAdmin")
        })

        it("publie les contrats dans le document OpenAPI", async () => {
            const reply = await request(createDocumentedApp(), "GET", "/api/docs/json")

            expect(reply.statusCode).toBe(200)
            expect(reply.headers.get("content-type")).toBe("application/json")

            const spec = reply.body
            expect(spec.openapi).toBe("3.0.0")
            expect(spec.info).toMatchObject({
                title: "Raiton Examples — Validation & contrats",
                version: "0.1.0",
            })
            expect(Object.keys(spec.paths).sort()).toEqual([
                "/users/",
                "/users/:id",
                "/users/:id/promote",
            ])
            expect(Object.keys(spec.paths["/users/:id"]).sort()).toEqual([
                "delete",
                "get",
                "patch",
                "put",
            ])

            // Query parameters come straight from `UserListQuerySchema`.
            const query = spec.paths["/users/"].get.parameters
            expect(query.map((parameter: any) => parameter.name)).toEqual(["role", "q", "email"])
            expect(query.every((parameter: any) => parameter.in === "query")).toBe(true)
            expect(query[2].schema).toEqual({format: "email", type: "string"})

            // The body schema is inlined, with required fields and bounds.
            const body = spec.paths["/users/"].post.requestBody
            expect(body.required).toBe(true)
            expect(body.content["application/json"].schema.required).toEqual(["email", "name"])
            expect(body.content["application/json"].schema.properties.age)
                .toEqual({minimum: 18, type: "integer"})

            // `@Example` and the validation errors are exported verbatim.
            expect(spec.paths["/users/"].post["x-raiton-examples"]).toEqual([{
                name: "create",
                body: {email: "grace@example.com", name: "Grace Hopper", age: 30},
                expectedStatus: 201,
            }])
            expect(spec.paths["/users/"].post["x-raiton-errors"].map((error: any) => error.code))
                .toContain("VALIDATION_ERROR")
            expect(spec.paths["/users/"].post.responses["400"].description)
                .toBe("VALIDATION_ERROR: The request does not match the input contract.")
        })

        it("sert la page HTML de documentation", async () => {
            const reply = await request(createDocumentedApp(), "GET", "/api/docs")

            expect(reply.statusCode).toBe(200)
            expect(reply.headers.get("content-type")).toBe("text/html")
            expect(reply.body).toStartWith("<!DOCTYPE html>")
            expect(reply.body).toContain("<redoc")
            expect(reply.body).toContain('spec-url="docs/json"')
        })
    })
})

import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {validateContract} from "raiton/contracts"
import {UsersController} from "../source/controllers/users.controller.ts"
import {CreateUserSchema} from "../source/users/user.contract.ts"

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
    compileController(UsersController, app)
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

describe("04 — validation & contrats", () => {
    it("valide une entrée et renvoie la ressource créée", async () => {
        const app = createApp()

        const created = await request(app, "POST", "/api/users", {
            email: "grace@example.com",
            name: "Grace Hopper",
            age: 30,
        })

        expect(created.statusCode).toBe(201)
        expect(created.body.data.email).toBe("grace@example.com")
        expect(created.body.data.role).toBe("member")
        expect(created.body.data.id).toBeString()

        const list = await request(app, "GET", "/api/users")
        expect(list.statusCode).toBe(200)
        expect(list.body).toHaveLength(2)
    })

    it("rejette un corps invalide avant le handler", async () => {
        const app = createApp()

        const invalid = await request(app, "POST", "/api/users", {
            email: "pas-un-email",
            name: "A",
        })

        expect(invalid.statusCode).toBe(400)
        expect(invalid.body.code).toBe("VALIDATION_ERROR")
        expect(invalid.body.details.some((issue: any) => issue.path === "email")).toBe(true)
        expect(invalid.body.details.some((issue: any) => issue.path === "name")).toBe(true)

        // Le handler n'a pas été exécuté : la liste n'a pas changé.
        const list = await request(app, "GET", "/api/users")
        expect(list.body).toHaveLength(1)
    })

    it("préfixe les erreurs des paramètres composites", async () => {
        const reply = await request(createApp(), "GET", "/api/users/pas-un-uuid")

        expect(reply.statusCode).toBe(400)
        expect(reply.body.code).toBe("VALIDATION_ERROR")
        expect(reply.body.details[0].path).toBe("params.id")
    })

    it("met à jour avec un contrat partiel", async () => {
        const app = createApp()
        const list = await request(app, "GET", "/api/users")
        const id = list.body[0].id

        const updated = await request(app, "PATCH", `/api/users/${id}`, {name: "Ada Byron"})

        expect(updated.statusCode).toBe(200)
        expect(updated.body.name).toBe("Ada Byron")
        expect(updated.body.email).toBe("ada@example.com")
    })

    it("expose les contrats hors HTTP pour les tests et les outils", async () => {
        const invalid = await validateContract(CreateUserSchema, {
            email: "invalide",
            name: "A",
        })

        expect(invalid.success).toBe(false)
        expect(invalid.issues.map((issue) => issue.path)).toContain("email")
    })
})

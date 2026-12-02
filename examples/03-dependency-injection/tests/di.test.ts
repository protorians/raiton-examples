import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {AuditController} from "../source/controllers/audit.controller.ts"
import {TasksController} from "../source/controllers/tasks.controller.ts"
import {AuditService} from "../source/tasks/audit.service.ts"
import {TasksRepository} from "../source/tasks/tasks.repository.ts"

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
    compileController(TasksController, app)
    compileController(AuditController, app)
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

function repository(): TasksRepository {
    return Application.container.get<TasksRepository>("TasksRepository")!
}

function audit(): AuditService {
    return Application.container.get<AuditService>("AuditService")!
}

beforeEach(() => {
    repository().clear()
    audit().clear()
})

describe("03 — dependency injection", () => {
    it("partage un singleton et déclenche le cycle de vie", () => {
        const first = repository()
        const second = Application.container.get<TasksRepository>("TasksRepository")

        expect(first).toBe(second!)
        expect(first.mounted).toBe(true)
        expect(first.initializedAt).toBeInstanceOf(Date)
    })

    it("crée et liste des tâches via la chaîne contrôleur → service → dépôt", async () => {
        const app = createApp()

        const created = await request(app, "POST", "/api/tasks", {title: "Écrire un exemple"})
        expect(created.statusCode).toBe(201)
        expect(created.body.data.title).toBe("Écrire un exemple")
        expect(created.body.data.done).toBe(false)

        const list = await request(app, "GET", "/api/tasks")
        expect(list.statusCode).toBe(200)
        expect(list.body).toHaveLength(1)
        expect(list.body[0].id).toBe(created.body.data.id)
    })

    it("met à jour et traduit les erreurs métier en HTTP", async () => {
        const app = createApp()

        const created = await request(app, "POST", "/api/tasks", {title: "Relire"})
        const id = created.body.data.id

        const updated = await request(app, "PATCH", `/api/tasks/${id}`, {done: true})
        expect(updated.statusCode).toBe(200)
        expect(updated.body.done).toBe(true)

        const missing = await request(app, "GET", "/api/tasks/inconnue")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("TASK_NOT_FOUND")

        const removed = await request(app, "DELETE", `/api/tasks/${id}`)
        expect(removed.statusCode).toBe(204)

        const gone = await request(app, "GET", `/api/tasks/${id}`)
        expect(gone.statusCode).toBe(404)
    })

    it("expose un service transversal injecté", async () => {
        const app = createApp()

        await request(app, "POST", "/api/tasks", {title: "Tracer"})

        const trail = await request(app, "GET", "/api/audit")
        expect(trail.statusCode).toBe(200)
        expect(trail.body.entries).toHaveLength(1)
        expect(trail.body.entries[0].action).toStartWith("created:")
    })
})

import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {AuditController} from "../source/controllers/audit.controller.ts"
import {DiagnosticsController} from "../source/controllers/diagnostics.controller.ts"
import {TasksController} from "../source/controllers/tasks.controller.ts"
import {AuditService} from "../source/tasks/audit.service.ts"
import {RequestStampService} from "../source/tasks/request-stamp.service.ts"
import {TasksRepository} from "../source/tasks/tasks.repository.ts"
import {TasksService} from "../source/tasks/tasks.service.ts"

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
    compileController(DiagnosticsController, app)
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

/** Enveloppe commune aux `HttpException` levées par les contrôleurs. */
function expectEnvelope(reply: MockReply, statusCode: number, code: string) {
    expect(reply.statusCode).toBe(statusCode)
    expect(reply.body).toMatchObject({
        error: true,
        schemaVersion: "1.0.0",
        code,
        statusCode,
    })
    expect(reply.body.errorCode).toBe(code)
    expect(reply.body.docsUrl).toStartWith("https://protorians.github.io/raiton.docs/en/docs/6.x/")
    expect(reply.body.requestId).toBeString()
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

async function seedTasks(app: Application): Promise<string[]> {
    const titles = ["Écrire un exemple", "Relire l'article", "Publier la version"]
    const ids: string[] = []

    for (const title of titles) {
        const created = await request(app, "POST", "/api/tasks", {title})
        ids.push(created.body.data.id)
    }

    return ids
}

describe("03 — dependency injection", () => {
    describe("conteneur et cycle de vie", () => {
        it("partage un singleton et déclenche le cycle de vie", () => {
            const first = repository()
            const second = Application.container.get<TasksRepository>("TasksRepository")

            expect(first).toBe(second!)
            expect(first.mounted).toBe(true)
            expect(first.initializedAt).toBeInstanceOf(Date)
            expect(first.lifecycle).toEqual(["onInit", "onMount"])

            // The same singleton is reachable by class token and by name, and
            // it is the very instance injected into the service graph.
            expect(Application.container.resolve(TasksRepository)).toBe(first)
            expect(Application.container.resolve(TasksService)).toBe(
                Application.container.get<TasksService>("TasksService")!,
            )
        })

        it("résout un transient en une nouvelle instance à chaque appel", () => {
            const first = Application.container.resolve(RequestStampService)
            const second = Application.container.resolve(RequestStampService)

            expect(first).not.toBe(second)
            expect(first.id).toBeString()
            expect(first.id).not.toBe(second.id)
        })

        it("distingue singleton et transient à chaque requête HTTP", async () => {
            const app = createApp()

            const first = await request(app, "GET", "/api/diagnostics/lifetimes")
            expect(first.statusCode).toBe(200)
            expect(first.body.singleton.sameInstance).toBe(true)
            expect(first.body.singleton.mounted).toBe(true)
            expect(first.body.singleton.lifecycle).toEqual(["onInit", "onMount"])
            expect(first.body.singleton.initializedAt).toEndWith("Z")
            expect(first.body.transient.sameInstance).toBe(false)
            expect(first.body.transient.first).not.toBe(first.body.transient.second)

            const second = await request(app, "GET", "/api/diagnostics/lifetimes")
            const ids = [
                first.body.transient.first,
                first.body.transient.second,
                second.body.transient.first,
                second.body.transient.second,
            ]

            // A transient dependency is rebuilt on every resolution: no two
            // stamps share an identity, even across requests.
            expect(new Set(ids).size).toBe(4)
            expect(second.body.singleton.initializedAt).toBe(first.body.singleton.initializedAt)
        })
    })

    describe("création et lecture", () => {
        it("crée une tâche en 201 avec un payload exact", async () => {
            const app = createApp()

            const created = await request(app, "POST", "/api/tasks", {title: "Écrire un exemple"})

            expect(created.statusCode).toBe(201)
            expect(created.body.statusCode).toBe(201)
            expect(created.body.data.id).toBeString()
            expect(created.body.data.title).toBe("Écrire un exemple")
            expect(created.body.data.done).toBe(false)
            expect(created.body.data.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
            expect(Object.keys(created.body.data).sort()).toEqual(
                ["createdAt", "done", "id", "title"],
            )
        })

        it("normalise le titre et refuse les titres invalides sans écrire", async () => {
            const app = createApp()

            const padded = await request(app, "POST", "/api/tasks", {title: "  Écrire  "})
            expect(padded.statusCode).toBe(201)
            expect(padded.body.data.title).toBe("Écrire")

            const blank = await request(app, "POST", "/api/tasks", {title: "   "})
            expectEnvelope(blank, 400, "TITLE_REQUIRED")
            expect(blank.body.message).toBe("Le titre est obligatoire")

            const missing = await request(app, "POST", "/api/tasks", {})
            expectEnvelope(missing, 400, "TITLE_REQUIRED")

            // `@Body()` is untyped at runtime: a number is not a title.
            const numeric = await request(app, "POST", "/api/tasks", {title: 42})
            expectEnvelope(numeric, 400, "TITLE_REQUIRED")

            // Failed requests never reach the service, so nothing was stored
            // and no audit entry was emitted.
            const list = await request(app, "GET", "/api/tasks")
            expect(list.body).toHaveLength(1)
            expect(audit().total).toBe(1)
        })

        it("liste dans l'ordre de création et récupère par identifiant", async () => {
            const app = createApp()
            const [firstId, secondId] = await seedTasks(app)

            const list = await request(app, "GET", "/api/tasks")
            expect(list.statusCode).toBe(200)
            expect(list.body.map((task: any) => task.id)).toEqual([firstId, secondId, expect.any(String)])
            expect(list.body.map((task: any) => task.title)).toEqual([
                "Écrire un exemple",
                "Relire l'article",
                "Publier la version",
            ])

            const found = await request(app, "GET", `/api/tasks/${secondId}`)
            expect(found.statusCode).toBe(200)
            expect(found.body).toEqual({
                id: secondId,
                title: "Relire l'article",
                done: false,
                createdAt: expect.any(String),
            })

            const missing = await request(app, "GET", "/api/tasks/inconnue")
            expectEnvelope(missing, 404, "TASK_NOT_FOUND")
            expect(missing.body.message).toBe("Tâche introuvable : inconnue")
        })
    })

    describe("filtres et statistiques", () => {
        it("filtre par done et q avec des bornes exactes", async () => {
            const app = createApp()
            const [firstId] = await seedTasks(app)
            await request(app, "POST", `/api/tasks/${firstId}/complete`)

            const done = await request(app, "GET", "/api/tasks?done=true")
            expect(done.statusCode).toBe(200)
            expect(done.body.map((task: any) => task.id)).toEqual([firstId])

            const pending = await request(app, "GET", "/api/tasks?done=false")
            expect(pending.body).toHaveLength(2)
            expect(pending.body.every((task: any) => task.done === false)).toBe(true)

            // `q` is trimmed and case-insensitive, but still a substring match.
            const searched = await request(app, "GET", "/api/tasks?q=%20RELIRE%20")
            expect(searched.body).toHaveLength(1)
            expect(searched.body[0].title).toBe("Relire l'article")

            const none = await request(app, "GET", "/api/tasks?q=zzz")
            expect(none.statusCode).toBe(200)
            expect(none.body).toEqual([])

            const blank = await request(app, "GET", "/api/tasks?q=%20")
            expect(blank.body).toHaveLength(3)

            const combined = await request(app, "GET", "/api/tasks?done=false&q=relire")
            expect(combined.body).toHaveLength(1)
        })

        it("rejette une valeur de filtre done non booléenne", async () => {
            const app = createApp()

            const maybe = await request(app, "GET", "/api/tasks?done=maybe")
            expectEnvelope(maybe, 400, "INVALID_DONE_FILTER")
            expect(maybe.body.message).toBe("done doit valoir true ou false")

            // The literals are case-sensitive: `TRUE` is not `true`.
            const upper = await request(app, "GET", "/api/tasks?done=TRUE")
            expect(upper.statusCode).toBe(400)
            expect(upper.body.errorCode).toBe("INVALID_DONE_FILTER")

            const empty = await request(app, "GET", "/api/tasks?done=")
            expect(empty.statusCode).toBe(400)
            expect(empty.body.errorCode).toBe("INVALID_DONE_FILTER")
        })

        it("calcule des statistiques exactes, y compris sur un jeu vide", async () => {
            const app = createApp()

            const empty = await request(app, "GET", "/api/tasks/stats")
            expect(empty.statusCode).toBe(200)
            expect(empty.body).toEqual({total: 0, done: 0, pending: 0, completionRate: 0})

            const [firstId, secondId] = await seedTasks(app)
            await request(app, "POST", `/api/tasks/${firstId}/complete`)

            const third = await request(app, "GET", "/api/tasks/stats")
            expect(third.body).toEqual({total: 3, done: 1, pending: 2, completionRate: 33})

            await request(app, "POST", `/api/tasks/${secondId}/complete`)
            const twice = await request(app, "GET", "/api/tasks/stats")
            expect(twice.body).toEqual({total: 3, done: 2, pending: 1, completionRate: 67})
        })
    })

    describe("mises à jour", () => {
        it("met à jour partiellement et renvoie la tâche fusionnée", async () => {
            const app = createApp()
            const created = await request(app, "POST", "/api/tasks", {title: "Relire"})
            const id = created.body.data.id

            const completed = await request(app, "PATCH", `/api/tasks/${id}`, {done: true})
            expect(completed.statusCode).toBe(200)
            expect(completed.body).toEqual({
                id,
                title: "Relire",
                done: true,
                createdAt: created.body.data.createdAt,
            })

            const renamed = await request(app, "PATCH", `/api/tasks/${id}`, {title: "  Relire deux fois  "})
            expect(renamed.body.title).toBe("Relire deux fois")
            expect(renamed.body.done).toBe(true)

            const missing = await request(app, "PATCH", "/api/tasks/inconnue", {done: true})
            expectEnvelope(missing, 404, "TASK_NOT_FOUND")
        })

        it("rejette une mise à jour vide ou mal typée sans écrire", async () => {
            const app = createApp()
            const created = await request(app, "POST", "/api/tasks", {title: "Intacte"})
            const id = created.body.data.id
            const auditBefore = audit().total

            const empty = await request(app, "PATCH", `/api/tasks/${id}`, {})
            expectEnvelope(empty, 400, "EMPTY_UPDATE")
            expect(empty.body.message).toBe("Aucun champ à mettre à jour")

            const unknownField = await request(app, "PATCH", `/api/tasks/${id}`, {unknown: "x"})
            expectEnvelope(unknownField, 400, "EMPTY_UPDATE")

            const badDone = await request(app, "PATCH", `/api/tasks/${id}`, {done: "true"})
            expectEnvelope(badDone, 400, "INVALID_DONE_VALUE")
            expect(badDone.body.message).toBe("done doit être un booléen")

            const blankTitle = await request(app, "PATCH", `/api/tasks/${id}`, {title: "   ", done: true})
            expectEnvelope(blankTitle, 400, "TITLE_REQUIRED")

            // None of the four failures reached the service: no write, no
            // audit entry, no title left behind.
            const read = await request(app, "GET", `/api/tasks/${id}`)
            expect(read.body).toEqual(created.body.data)
            expect(audit().total).toBe(auditBefore)
        })
    })

    describe("complétion et suppression", () => {
        it("complète une tâche une seule fois", async () => {
            const app = createApp()
            const created = await request(app, "POST", "/api/tasks", {title: "Une seule fois"})
            const id = created.body.data.id

            const completed = await request(app, "POST", `/api/tasks/${id}/complete`)
            expect(completed.statusCode).toBe(200)
            expect(completed.body).toEqual({...created.body.data, done: true})

            const again = await request(app, "POST", `/api/tasks/${id}/complete`)
            expectEnvelope(again, 409, "TASK_ALREADY_DONE")
            expect(again.body.message).toBe(`Tâche déjà terminée : ${id}`)

            const unknown = await request(app, "POST", "/api/tasks/inconnue/complete")
            expectEnvelope(unknown, 404, "TASK_NOT_FOUND")
        })

        it("supprime en 204 puis renvoie 404", async () => {
            const app = createApp()
            const [firstId] = await seedTasks(app)

            const removed = await request(app, "DELETE", `/api/tasks/${firstId}`)
            expect(removed.statusCode).toBe(204)

            const gone = await request(app, "GET", `/api/tasks/${firstId}`)
            expectEnvelope(gone, 404, "TASK_NOT_FOUND")

            // Deleting twice is a 404, not a silent success.
            const again = await request(app, "DELETE", `/api/tasks/${firstId}`)
            expectEnvelope(again, 404, "TASK_NOT_FOUND")

            const stats = await request(app, "GET", "/api/tasks/stats")
            expect(stats.body).toEqual({total: 2, done: 0, pending: 2, completionRate: 0})
        })
    })

    describe("audit et couche transversale", () => {
        it("enregistre une entrée par mutation, la plus récente en tête", async () => {
            const app = createApp()
            const [firstId, secondId, thirdId] = await seedTasks(app)
            await request(app, "PATCH", `/api/tasks/${secondId}`, {done: true})
            await request(app, "DELETE", `/api/tasks/${firstId}`)

            const trail = await request(app, "GET", "/api/audit")
            expect(trail.statusCode).toBe(200)
            expect(trail.body.total).toBe(5)
            expect(trail.body.entries).toHaveLength(5)

            // Newest first: delete, update, then the three creations in
            // reverse creation order.
            expect(trail.body.entries.map((entry: any) => entry.action)).toEqual([
                `removed:${firstId}`,
                `updated:${secondId}`,
                `created:${thirdId}`,
                `created:${secondId}`,
                `created:${firstId}`,
            ])

            for (const entry of trail.body.entries) {
                expect(entry.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
            }
        })

        it("tronque le journal à ses 20 entrées les plus récentes", async () => {
            const app = createApp()
            const ids: string[] = []

            for (let index = 0; index < 25; index++) {
                const created = await request(app, "POST", "/api/tasks", {title: `Tâche ${index}`})
                ids.push(created.body.data.id)
            }

            const trail = await request(app, "GET", "/api/audit")
            expect(trail.body.total).toBe(25)
            expect(trail.body.entries).toHaveLength(20)
            expect(trail.body.entries[0].action).toBe(`created:${ids[24]}`)
            expect(trail.body.entries[19].action).toBe(`created:${ids[5]}`)

            const limited = await request(app, "GET", "/api/audit?limit=2")
            expect(limited.body.entries.map((entry: any) => entry.action)).toEqual([
                `created:${ids[24]}`,
                `created:${ids[23]}`,
            ])
            expect(limited.body.total).toBe(25)

            const large = await request(app, "GET", "/api/audit?limit=100")
            expect(large.statusCode).toBe(200)
            expect(large.body.entries).toHaveLength(20)
        })

        it("valide la limite du journal d'audit", async () => {
            const app = createApp()
            await seedTasks(app)

            const zero = await request(app, "GET", "/api/audit?limit=0")
            expectEnvelope(zero, 400, "INVALID_AUDIT_LIMIT")
            expect(zero.body.message).toBe("limit doit être un entier entre 1 et 100")

            const tooBig = await request(app, "GET", "/api/audit?limit=101")
            expectEnvelope(tooBig, 400, "INVALID_AUDIT_LIMIT")

            const negative = await request(app, "GET", "/api/audit?limit=-1")
            expectEnvelope(negative, 400, "INVALID_AUDIT_LIMIT")

            const text = await request(app, "GET", "/api/audit?limit=abc")
            expectEnvelope(text, 400, "INVALID_AUDIT_LIMIT")

            // `parseInt` keeps the integer part, so `2.5` is accepted as `2`.
            const decimal = await request(app, "GET", "/api/audit?limit=2.5")
            expect(decimal.statusCode).toBe(200)
            expect(decimal.body.entries).toHaveLength(2)
        })
    })
})

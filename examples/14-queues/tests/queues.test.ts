import "reflect-metadata"
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it} from "bun:test"
import {
    Application,
    compileController,
    QueueManager,
    QueueRegistry,
    RaitonConfig,
} from "raiton/core"
import type {QueueService} from "raiton/core"
import type {JobInterface} from "raiton/types"
import {QueuesController, ReportsQueueController} from "../source/controllers/queues.controller.ts"
import {ReceiptsController} from "../source/controllers/receipts.controller.ts"
import {SignupsController} from "../source/controllers/signups.controller.ts"
import {EmailService} from "../source/jobs/email.service.ts"
import {ReportService} from "../source/jobs/report.service.ts"
import type {WelcomeEmailPayload} from "../source/jobs/job.types.ts"
import "../source/processors/email.processor.ts"
import "../source/processors/report.processor.ts"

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

function mails(): EmailService {
    return Application.container.get<EmailService>("EmailService")!
}

function reports(): ReportService {
    return Application.container.get<ReportService>("ReportService")!
}

function emailsQueue(): QueueService<WelcomeEmailPayload> {
    return QueueManager.current.service("emails")
}

function reportsQueue(): QueueService {
    return QueueManager.current.service("reports")
}

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(SignupsController, app)
    compileController(ReceiptsController, app)
    compileController(QueuesController, app)
    compileController(ReportsQueueController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (await check()) return
        await Bun.sleep(20)
    }
    throw new Error("Condition not met before timeout")
}

async function waitForJob(id: string) {
    let current: JobInterface | undefined
    await waitFor(async () => {
        current = await emailsQueue().getJob(id)
        return current?.status === "completed" || current?.status === "failed"
    })
    return current!
}

beforeAll(async () => {
    RaitonConfig.reset()
    RaitonConfig.current.set("bull", {
        enabled: true,
        prefix: "raiton:examples:test",
        queues: {
            emails: {concurrency: 2},
            reports: {concurrency: 1},
        },
        health: {enabled: false},
        shutdownTimeoutMs: 1_000,
    } as any)
    await QueueManager.current.start()
})

afterAll(async () => {
    await QueueManager.current.stop()
    RaitonConfig.reset()
})

beforeEach(async () => {
    mails().clear()
    reports().clear()
    await emailsQueue().drain()
    await reportsQueue().drain()
    await emailsQueue().resume()
    await reportsQueue().resume()
})

afterEach(async () => {
    await emailsQueue().resume()
    await reportsQueue().resume()
})

describe("14 — queues", () => {
    describe("processors", () => {
        it("déclare les processors et leurs jobs", () => {
            const email = QueueRegistry.processor("emails", "EmailProcessor")
            const report = QueueRegistry.processor("reports", "ReportProcessor")

            expect(email?.metadata.processes.map((process) => process.name)).toEqual([
                "send-welcome",
                "send-receipt",
            ])
            expect(email?.metadata.events.map((event) => event.event)).toEqual(["completed", "failed"])
            expect(email?.metadata.queue).toBe("emails")
            expect(report?.metadata.processes.map((process) => process.name)).toEqual(["build-report"])
            expect(report?.metadata.events.map((event) => event.event)).toEqual(["failed"])
            expect(QueueRegistry.queues()).toContain("emails")
            expect(QueueRegistry.queues()).toContain("reports")
        })
    })

    describe("traitement des jobs", () => {
        it("traite un job avec le worker et journalise l'événement completed", async () => {
            const job = await emailsQueue().add("send-welcome", {
                userId: "user_1",
                email: "ada@example.com",
                name: "Ada",
            }, {jobId: "welcome:user_1", attempts: 2})

            expect(job.status).toBe("waiting")
            expect(job.attemptsMade).toBe(0)

            const finished = await waitForJob(job.id)

            expect(finished.status).toBe("completed")
            expect(finished.attemptsMade).toBe(1)
            expect(finished.progress).toBe(100)
            expect((finished.returnValue as any)).toEqual({
                emailId: expect.any(String),
                userId: "user_1",
            })
            expect(mails().sent()[0]).toMatchObject({
                to: "ada@example.com",
                template: "welcome",
            })
            expect(mails().eventLog().some((entry) => entry.event === "completed" && entry.jobId === job.id)).toBe(true)

            const counts = await emailsQueue().counts()
            expect(counts.completed).toBeGreaterThanOrEqual(1)
        })

        it("journalise les événements du plus récent au plus ancien", async () => {
            const job = await emailsQueue().add("send-welcome", {
                userId: "user_order",
                email: "order@example.com",
                name: "Order",
            }, {jobId: "welcome:order", attempts: 1})

            await waitForJob(job.id)

            const log = mails().eventLog()
            expect(log[0].event).toBe("completed")
            expect(log[0].jobId).toBe(job.id)
            expect(log[0].jobName).toBe("send-welcome")
            expect(log[0].at).toBeString()
        })

        it("réessaie puis marque un job en échec après épuisement", async () => {
            const job = await reportsQueue().add("build-report", {userId: "user_fail", fail: true}, {
                jobId: "report:fail",
                attempts: 2,
                backoff: {type: "fixed", delay: 10},
            })

            let current: JobInterface | undefined
            await waitFor(async () => {
                current = await reportsQueue().getJob(job.id)
                return current?.status === "failed"
            })

            expect(current!.failedReason).toContain("Rapport impossible")
            // `attempts: 2` means the first run plus two retries.
            expect(current!.attemptsMade).toBe(3)
            expect(reports().failureLog()[0].jobId).toBe(job.id)
        })
    })

    describe("introspection des files", () => {
        it("liste les files connues et leur configuration", async () => {
            const app = createApp()

            const reply = await request(app, "GET", "/api/queues")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.queues).toEqual([
                {name: "emails", config: {concurrency: 2}},
                {name: "reports", config: {concurrency: 1}},
            ])
        })

        it("expose la santé du runtime de files", async () => {
            const app = createApp()
            const health = await request(app, "GET", "/api/queues/health")

            expect(health.statusCode).toBe(200)
            expect(health.body).toEqual({
                status: "healthy",
                enabled: true,
                running: true,
                backend: "memory",
                queues: 2,
                processors: 2,
            })
        })

        it("expose les compteurs avec leurs clés exactes", async () => {
            const app = createApp()

            await emailsQueue().add("send-welcome", {
                userId: "user_counts",
                email: "counts@example.com",
                name: "Counts",
            }, {jobId: "welcome:counts", attempts: 1})

            const reply = await request(app, "GET", "/api/queues/emails/counts")

            expect(reply.statusCode).toBe(200)
            expect(Object.keys(reply.body).sort()).toEqual([
                "active",
                "completed",
                "delayed",
                "failed",
                "paused",
                "stalled",
                "waiting",
            ])
            expect(reply.body.waiting + reply.body.active + reply.body.completed).toBeGreaterThanOrEqual(1)
            expect(reply.body.failed).toBe(0)
        })

        it("filtre les jobs par statut et rejette un statut inconnu", async () => {
            const app = createApp()

            const job = await emailsQueue().add("send-welcome", {
                userId: "user_filter",
                email: "filter@example.com",
                name: "Filter",
            }, {jobId: "welcome:filter", attempts: 1})
            await waitForJob(job.id)

            const completed = await request(app, "GET", "/api/queues/emails/jobs?status=completed")
            expect(completed.statusCode).toBe(200)
            expect(completed.body.jobs.map((entry: any) => entry.id)).toContain(job.id)

            const failed = await request(app, "GET", "/api/queues/emails/jobs?status=failed")
            expect(failed.body.jobs).toEqual([])

            // An empty value means "no filter".
            const unfiltered = await request(app, "GET", "/api/queues/emails/jobs?status=")
            expect(unfiltered.statusCode).toBe(200)
            expect(unfiltered.body.jobs.map((entry: any) => entry.id)).toContain(job.id)

            const invalid = await request(app, "GET", "/api/queues/emails/jobs?status=done")
            expect(invalid.statusCode).toBe(400)
            expect(invalid.body.errorCode).toBe("QUEUE_STATUS_INVALID")
            expect(invalid.body.message).toContain("done")
        })

        it("retourne le détail d'un job et distingue les files", async () => {
            const app = createApp()

            await emailsQueue().pause()
            const waiting = await emailsQueue().add("send-welcome", {
                userId: "user_detail",
                email: "detail@example.com",
                name: "Detail",
            }, {jobId: "welcome:detail", attempts: 2})

            const detail = await request(app, "GET", `/api/queues/emails/jobs/${waiting.id}`)
            expect(detail.statusCode).toBe(200)
            expect(detail.body).toMatchObject({
                id: "welcome:detail",
                name: "send-welcome",
                queue: "emails",
                status: "waiting",
                attemptsMade: 0,
                progress: 0,
            })
            expect(detail.body.data).toEqual({
                userId: "user_detail",
                email: "detail@example.com",
                name: "Detail",
            })

            // Same id looked up in another queue is a 404, not a cross-queue hit.
            const wrongQueue = await request(app, "GET", `/api/queues/reports/jobs/${waiting.id}`)
            expect(wrongQueue.statusCode).toBe(404)
            expect(wrongQueue.body.errorCode).toBe("JOB_NOT_FOUND")

            const unknown = await request(app, "GET", "/api/queues/emails/jobs/unknown")
            expect(unknown.statusCode).toBe(404)
            expect(unknown.body.errorCode).toBe("JOB_NOT_FOUND")

            await emailsQueue().resume()
        })
    })

    describe("producteurs HTTP", () => {
        it("pousse un signup, traite le job et expose compteurs, liste et détail", async () => {
            const app = createApp()

            const created = await request(app, "POST", "/api/signups", {
                email: "  grace@example.com  ",
                name: "  Grace  ",
            })

            expect(created.statusCode).toBe(202)
            expect(created.body.statusCode).toBe(202)
            expect(created.body.data.email).toBe("grace@example.com")
            expect(created.body.data.name).toBe("Grace")
            expect(created.body.data.userId).toBeString()

            const job = created.body.data.job
            expect(job.name).toBe("send-welcome")
            expect(job.queue).toBe("emails")
            expect(["waiting", "active", "completed"]).toContain(job.status)
            expect(job.id).toBe(`welcome:${created.body.data.userId}`)

            const finished = await waitForJob(job.id)
            expect(finished.status).toBe("completed")

            const counts = await request(app, "GET", "/api/queues/emails/counts")
            expect(counts.body.completed).toBeGreaterThanOrEqual(1)

            const jobs = await request(app, "GET", "/api/queues/emails/jobs?status=completed")
            expect(jobs.body.jobs.some((entry: any) => entry.id === job.id)).toBe(true)

            const detail = await request(app, "GET", `/api/queues/emails/jobs/${job.id}`)
            expect(detail.statusCode).toBe(200)
            expect(detail.body.name).toBe("send-welcome")
            expect(detail.body.returnValue.userId).toBe(created.body.data.userId)

            const missing = await request(app, "GET", "/api/queues/inconnue/counts")
            expect(missing.statusCode).toBe(404)
            expect(missing.body.errorCode).toBe("QUEUE_NOT_FOUND")
        })

        it("refuse un signup sans email valide ou sans nom et n'enfile rien", async () => {
            const app = createApp()

            const cases = [
                {},
                {email: "not-an-email", name: "Ada"},
                {email: "ada@example.com", name: "A"},
                {email: "ada@example.com", name: "x".repeat(81)},
            ]

            for (const body of cases) {
                const reply = await request(app, "POST", "/api/signups", body)
                expect(reply.statusCode).toBe(400)
                expect(reply.body.errorCode).toBe("SIGNUP_INVALID")
            }

            expect(await emailsQueue().list()).toHaveLength(0)
            expect(mails().sent()).toHaveLength(0)
        })

        it("met en file un reçu, le déduplique par userId et valide l'entrée", async () => {
            const app = createApp()

            const created = await request(app, "POST", "/api/receipts", {
                userId: "user_receipt",
                email: "ada@example.com",
                amount: 42.5,
            })

            expect(created.statusCode).toBe(202)
            const id = created.body.data.id
            expect(created.body.data.name).toBe("send-receipt")
            expect(created.body.data.queue).toBe("emails")

            const finished = await waitForJob(id)
            expect(finished.status).toBe("completed")
            expect((finished.returnValue as any).emailId).toBeString()
            expect(mails().sent()[0].template).toBe("receipt:42.5")

            // Same jobId: the backend returns the existing (completed) job and
            // the worker is not invoked again.
            const duplicate = await request(app, "POST", "/api/receipts", {
                userId: "user_receipt",
                email: "other@example.com",
                amount: 99,
            })

            expect(duplicate.statusCode).toBe(202)
            expect(duplicate.body.data.id).toBe(id)
            expect(duplicate.body.data.status).toBe("completed")
            expect(mails().sent()).toHaveLength(1)
        })

        it("rejette les champs de reçu incohérents", async () => {
            const app = createApp()

            const cases = [
                {userId: "u", email: "", amount: 10},
                {userId: "u", email: "ada@example.com", amount: 0},
                {userId: "u", email: "ada@example.com", amount: -5},
                {userId: "u", email: "ada@example.com", amount: "abc"},
            ]

            for (const body of cases) {
                const reply = await request(app, "POST", "/api/receipts", body)
                expect(reply.statusCode).toBe(400)
                expect(reply.body.errorCode).toBe("RECEIPT_INVALID")
            }

            expect(await emailsQueue().list()).toHaveLength(0)
        })

        it("accepte un montant numérique sous forme de chaîne", async () => {
            const app = createApp()

            const created = await request(app, "POST", "/api/receipts", {
                userId: "user_string_amount",
                email: "ada@example.com",
                amount: "10.5",
            })

            expect(created.statusCode).toBe(202)
            const finished = await waitForJob(created.body.data.id)
            expect(finished.status).toBe("completed")
            expect(mails().sent()[0].template).toBe("receipt:10.5")
        })

        it("crée un job distinct par utilisateur", async () => {
            const app = createApp()

            const first = await request(app, "POST", "/api/receipts", {
                userId: "user_a",
                email: "a@example.com",
                amount: 1,
            })
            const second = await request(app, "POST", "/api/receipts", {
                userId: "user_b",
                email: "b@example.com",
                amount: 2,
            })

            expect(first.body.data.id).toBe("receipt:user_a")
            expect(second.body.data.id).toBe("receipt:user_b")

            await waitForJob(first.body.data.id)
            await waitForJob(second.body.data.id)
            expect(mails().sent()).toHaveLength(2)
        })
    })

    describe("rapports", () => {
        it("génère un rapport et laisse le journal d'échecs vide", async () => {
            const app = createApp()

            const queued = await request(app, "POST", "/api/reports", {userId: "user_ok"})
            expect(queued.statusCode).toBe(202)
            expect(queued.body.data.name).toBe("build-report")
            expect(queued.body.data.queue).toBe("reports")

            const id = queued.body.data.id
            await waitFor(async () => (await reportsQueue().getJob(id))?.status === "completed")

            const list = await request(app, "GET", "/api/reports")
            expect(list.statusCode).toBe(200)
            expect(list.body.failures).toEqual([])
            expect(list.body.reports).toHaveLength(1)
            expect(list.body.reports[0]).toMatchObject({userId: "user_ok", jobId: id})
        })

        it("met en file un rapport en échec et expose les failures", async () => {
            const app = createApp()

            const queued = await request(app, "POST", "/api/reports", {
                userId: "user_42",
                fail: true,
            })

            expect(queued.statusCode).toBe(202)
            const id = queued.body.data.id

            await waitFor(async () => (await reportsQueue().getJob(id))?.status === "failed")

            const list = await request(app, "GET", "/api/reports")
            expect(list.statusCode).toBe(200)
            expect(list.body.reports).toEqual([])
            expect(list.body.failures.length).toBeGreaterThanOrEqual(1)
            expect(list.body.failures[0].jobId).toBe(id)
            expect(list.body.failures[0].error).toContain("Rapport impossible")
        })

        it("utilise user_demo quand userId est absent", async () => {
            const app = createApp()

            const queued = await request(app, "POST", "/api/reports", {})

            expect(queued.statusCode).toBe(202)
            const job = await reportsQueue().getJob(queued.body.data.id)
            expect(job?.data.userId).toBe("user_demo")
            expect(job?.opts.attempts).toBe(2)
            expect(job?.opts.backoff).toEqual({type: "fixed", delay: 10})
        })
    })

    describe("exploitation", () => {
        it("réessaie un job en échec et refuse un job non éligible", async () => {
            const app = createApp()
            const job = await reportsQueue().add("build-report", {userId: "user_retry", fail: true}, {
                jobId: "report:retry",
                attempts: 1,
                backoff: {type: "fixed", delay: 5},
            })

            await waitFor(async () => (await reportsQueue().getJob(job.id))?.status === "failed")

            const retried = await request(app, "POST", `/api/queues/reports/jobs/${job.id}/retry`)
            expect(retried.statusCode).toBe(200)
            expect(retried.body.retried).toBe(true)

            // The payload still fails: retrying replays the same processor.
            await waitFor(async () => (await reportsQueue().getJob(job.id))?.status === "failed")

            const completed = await emailsQueue().add("send-welcome", {
                userId: "user_non_retryable",
                email: "done@example.com",
                name: "Done",
            }, {jobId: "welcome:non-retryable", attempts: 1})
            const finished = await waitForJob(completed.id)
            expect(finished.status).toBe("completed")

            const conflict = await request(app, "POST", `/api/queues/emails/jobs/${completed.id}/retry`)
            expect(conflict.statusCode).toBe(409)
            expect(conflict.body.errorCode).toBe("JOB_NOT_RETRYABLE")
            expect(conflict.body.message).toContain("completed")

            const missing = await request(app, "POST", "/api/queues/emails/jobs/unknown/retry")
            expect(missing.statusCode).toBe(404)
            expect(missing.body.errorCode).toBe("JOB_NOT_FOUND")
        })

        it("supprime un job et expose 404 pour un job inconnu", async () => {
            const app = createApp()

            await request(app, "POST", "/api/queues/emails/pause")
            const waiting = await emailsQueue().add("send-welcome", {
                userId: "user_removed",
                email: "removed@example.com",
                name: "Removed",
            }, {jobId: "welcome:removed"})

            const removed = await request(app, "DELETE", `/api/queues/emails/jobs/${waiting.id}`)
            expect(removed.statusCode).toBe(200)
            expect(removed.body).toEqual({removed: true, id: "welcome:removed"})
            expect(await emailsQueue().getJob(waiting.id)).toBeUndefined()

            const again = await request(app, "DELETE", `/api/queues/emails/jobs/${waiting.id}`)
            expect(again.statusCode).toBe(404)
            expect(again.body.errorCode).toBe("JOB_NOT_FOUND")

            await emailsQueue().resume()
        })

        it("pause, reprend et draine une file via HTTP", async () => {
            const app = createApp()

            const paused = await request(app, "POST", "/api/queues/emails/pause")
            expect(paused.statusCode).toBe(200)
            expect(paused.body).toEqual({paused: true})

            const waiting = await emailsQueue().add("send-welcome", {
                userId: "user_waiting",
                email: "waiting@example.com",
                name: "Waiting",
            }, {jobId: "welcome:waiting"})

            await Bun.sleep(120)
            expect((await emailsQueue().getJob(waiting.id))?.status).toBe("waiting")
            expect((await emailsQueue().counts()).waiting).toBe(1)

            const resumed = await request(app, "POST", "/api/queues/emails/resume")
            expect(resumed.body).toEqual({paused: false})

            await waitForJob(waiting.id)

            const drained = await request(app, "POST", "/api/queues/emails/drain")
            expect(drained.statusCode).toBe(200)
            expect(drained.body.drained).toBe(true)
            expect(drained.body.counts.completed).toBe(0)
            expect(await emailsQueue().getJob(waiting.id)).toBeUndefined()
        })
    })
})

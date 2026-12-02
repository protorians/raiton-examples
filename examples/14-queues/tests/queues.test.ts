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

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(SignupsController, app)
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
    await QueueManager.current.service("reports").drain()
    await QueueManager.current.service("emails").resume()
    await QueueManager.current.service("reports").resume()
})

afterEach(async () => {
    await emailsQueue().resume()
    await QueueManager.current.service("reports").resume()
})

describe("14 — queues", () => {
    it("déclare les processors et leurs jobs", () => {
        const email = QueueRegistry.processor("emails", "EmailProcessor")
        const report = QueueRegistry.processor("reports", "ReportProcessor")

        expect(email?.metadata.processes.map((process) => process.name)).toEqual([
            "send-welcome",
            "send-receipt",
        ])
        expect(email?.metadata.events.map((event) => event.event)).toContain("completed")
        expect(report?.metadata.processes.map((process) => process.name)).toEqual(["build-report"])
        expect(QueueRegistry.queues()).toContain("emails")
        expect(QueueRegistry.queues()).toContain("reports")
    })

    it("traite un job avec le worker et journalise l'événement completed", async () => {
        const job = await emailsQueue().add("send-welcome", {
            userId: "user_1",
            email: "ada@example.com",
            name: "Ada",
        }, {jobId: "welcome:user_1", attempts: 2})

        const finished = await waitForJob(job.id)

        expect(finished.status).toBe("completed")
        expect(finished.attemptsMade).toBe(1)
        expect((finished.returnValue as any).emailId).toBeString()
        expect(mails().sent()[0].to).toBe("ada@example.com")
        expect(mails().sent()[0].template).toBe("welcome")
        expect(mails().eventLog().some((entry) => entry.event === "completed" && entry.jobId === job.id)).toBe(true)

        const counts = await emailsQueue().counts()
        expect(counts.completed).toBeGreaterThanOrEqual(1)
    })

    it("réessaie puis marque un job en échec après épuisement", async () => {
        const service = QueueManager.current.service("reports")
        const job = await service.add("build-report", {userId: "user_fail", fail: true}, {
            jobId: "report:fail",
            attempts: 2,
            backoff: {type: "fixed", delay: 10},
        })

        let current: JobInterface | undefined
        await waitFor(async () => {
            current = await service.getJob(job.id)
            return current?.status === "failed"
        })

        expect(current!.failedReason).toContain("Rapport impossible")
        expect(current!.attemptsMade).toBe(3)
        expect(reports().failureLog().length).toBeGreaterThanOrEqual(1)
    })

    it("pousse un job depuis HTTP et expose les compteurs et le job", async () => {
        const app = createApp()

        const created = await request(app, "POST", "/api/signups", {
            email: "grace@example.com",
            name: "Grace",
        })

        expect(created.statusCode).toBe(202)
        expect(created.body.data.email).toBe("grace@example.com")
        const id = created.body.data.job.id
        expect(id).toBeString()

        const finished = await waitForJob(id)
        expect(finished.status).toBe("completed")

        const counts = await request(app, "GET", "/api/queues/emails/counts")
        expect(counts.statusCode).toBe(200)
        expect(counts.body.completed).toBeGreaterThanOrEqual(1)

        const jobs = await request(app, "GET", "/api/queues/emails/jobs?status=completed")
        expect(jobs.statusCode).toBe(200)
        expect(jobs.body.jobs.some((job: any) => job.id === id)).toBe(true)

        const detail = await request(app, "GET", `/api/queues/emails/jobs/${id}`)
        expect(detail.statusCode).toBe(200)
        expect(detail.body.name).toBe("send-welcome")

        const missing = await request(app, "GET", "/api/queues/inconnue/counts")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("QUEUE_NOT_FOUND")
    })

    it("met en file un rapport en échec et expose les failures", async () => {
        const app = createApp()

        const queued = await request(app, "POST", "/api/reports", {
            userId: "user_42",
            fail: true,
        })

        expect(queued.statusCode).toBe(202)
        const id = queued.body.data.id

        const service = QueueManager.current.service("reports")
        await waitFor(async () => (await service.getJob(id))?.status === "failed")

        const list = await request(app, "GET", "/api/reports")
        expect(list.statusCode).toBe(200)
        expect(list.body.failures.length).toBeGreaterThanOrEqual(1)
        expect(list.body.failures[0].jobId).toBe(id)
    })

    it("pause, reprend et draine une file via HTTP", async () => {
        const app = createApp()
        const service = emailsQueue()

        const paused = await request(app, "POST", "/api/queues/emails/pause")
        expect(paused.statusCode).toBe(200)
        expect(paused.body.paused).toBe(true)

        const waiting = await service.add("send-welcome", {
            userId: "user_waiting",
            email: "waiting@example.com",
            name: "Waiting",
        }, {jobId: "welcome:waiting"})

        await Bun.sleep(120)
        expect((await service.getJob(waiting.id))?.status).toBe("waiting")

        const resumed = await request(app, "POST", "/api/queues/emails/resume")
        expect(resumed.body.paused).toBe(false)

        await waitForJob(waiting.id)

        const drained = await request(app, "POST", "/api/queues/emails/drain")
        expect(drained.statusCode).toBe(200)
        expect(drained.body.drained).toBe(true)
        expect(await service.getJob(waiting.id)).toBeUndefined()
    })
})

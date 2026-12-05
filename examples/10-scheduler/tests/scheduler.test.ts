import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {
    Application,
    compileController,
    compileScheduler,
    getSchedulerMetadata,
    SchedulerManager,
} from "raiton/core"
import {Scheduler, Task} from "raiton/framework"
import {ReportsController, SchedulerController} from "../source/controllers/scheduler.controller.ts"
import {ReportsService} from "../source/reports/reports.service.ts"
import {MaintenanceScheduler} from "../source/schedulers/maintenance.scheduler.ts"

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

function reports(): ReportsService {
    return Application.container.get<ReportsService>("ReportsService")!
}

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(ReportsController, app)
    compileController(SchedulerController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

async function waitFor(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (condition()) return
        await Bun.sleep(10)
    }
    throw new Error("Condition not met before timeout")
}

async function resetScheduler(): Promise<void> {
    await SchedulerManager.current.stop()
    for (const job of SchedulerManager.current.getJobs()) {
        SchedulerManager.current.cancel(job.name)
    }
    reports().clear()
}

beforeEach(async () => {
    await resetScheduler()
    compileScheduler(MaintenanceScheduler)
})

afterEach(async () => {
    await resetScheduler()
})

describe("10 — scheduler", () => {
    it("déclare les jobs et leurs options", () => {
        const metadata = getSchedulerMetadata(MaintenanceScheduler.prototype)

        expect(metadata.name).toBe("maintenance")
        expect(metadata.timezone).toBe("UTC")

        const byName = new Map(metadata.jobs.map((job) => [job.name, job]))
        expect(byName.get("maintenance:daily-cleanup")?.type).toBe("cron")
        expect(byName.get("maintenance:daily-cleanup")?.cron).toBe("0 3 * * *")
        expect(byName.get("maintenance:heartbeat")?.type).toBe("interval")
        expect(byName.get("maintenance:heartbeat")?.interval).toBe(30_000)
        expect(byName.get("maintenance:warmup")?.type).toBe("timeout")
        expect(byName.get("maintenance:warmup")?.delay).toBe(10_000)
        expect(byName.get("reports:generate")?.type).toBe("task")
        expect(byName.get("reports:generate")?.queue).toBe("reports")
    })

    it("exécute une tâche nommée en direct avec dispatch", async () => {
        const report = await SchedulerManager.current.dispatch("reports:generate", {format: "detail"})

        expect(report.format).toBe("detail")
        expect(report.taskId).toBeString()
        expect(reports().list()).toHaveLength(1)
        expect(reports().runLog()[0].job).toBe("reports:generate")
        expect(SchedulerManager.current.getJob("reports:generate")?.runCount).toBe(1)
    })

    it("consomme une tâche mise en file après le démarrage du scheduler", async () => {
        await SchedulerManager.current.start()

        const invocation = await SchedulerManager.current.enqueue("reports:generate", {format: "summary"})
        await waitFor(() => reports().list().some((report) => report.taskId === invocation.id))

        const report = reports().list().find((entry) => entry.taskId === invocation.id)!
        expect(report.format).toBe("summary")
        expect(invocation.queue).toBe("reports")
        expect(SchedulerManager.current.getJob("reports:generate")?.runCount).toBeGreaterThanOrEqual(1)
    })

    it("déclenche l'intervalle immédiat et expose les prochaines exécutions", async () => {
        await SchedulerManager.current.start()

        await waitFor(() => reports().runLog().some((entry) => entry.job === "maintenance:heartbeat"))

        const heartbeat = SchedulerManager.current.getJob("maintenance:heartbeat")!
        const cleanup = SchedulerManager.current.getJob("maintenance:daily-cleanup")!

        expect(heartbeat.nextRun).toBeInstanceOf(Date)
        expect(cleanup.nextRun).toBeInstanceOf(Date)
        expect(reports().runLog().some((entry) => entry.job === "maintenance:daily-cleanup")).toBe(false)
    })

    it("réessaie une tâche en échec selon la politique de retry", async () => {
        let attempts = 0

        @Scheduler({name: "test-retry"})
        class RetryScheduler {
            @Task("test:retry", {retries: 2, retryDelay: 1})
            async execute(): Promise<number> {
                attempts += 1
                if (attempts < 3) throw new Error("échec temporaire")
                return attempts
            }
        }

        compileScheduler(RetryScheduler)

        const result = await SchedulerManager.current.dispatch("test:retry")

        expect(result).toBe(3)
        expect(attempts).toBe(3)
        expect(SchedulerManager.current.getJob("test:retry")?.runCount).toBe(1)
        expect(SchedulerManager.current.getJob("test:retry")?.failCount).toBe(0)
    })

    it("valide le format, sert un rapport unique et permet sa suppression", async () => {
        await SchedulerManager.current.start()
        const app = createApp()

        const invalid = await request(app, "POST", "/api/reports", {format: "csv"})
        expect(invalid.statusCode).toBe(400)
        expect(invalid.body.errorCode).toBe("INVALID_REPORT_FORMAT")
        expect(reports().list()).toHaveLength(0)

        const invalidRun = await request(app, "POST", "/api/reports/run", {format: "csv"})
        expect(invalidRun.statusCode).toBe(400)
        expect(invalidRun.body.errorCode).toBe("INVALID_REPORT_FORMAT")

        const generated = await request(app, "POST", "/api/reports/run", {format: "detail"})
        expect(generated.statusCode).toBe(201)
        const id = generated.body.data.id as string

        const found = await request(app, "GET", `/api/reports/${id}`)
        expect(found.statusCode).toBe(200)
        expect(found.body.id).toBe(id)
        expect(found.body.format).toBe("detail")

        const deleted = await request(app, "DELETE", `/api/reports/${id}`)
        expect(deleted.statusCode).toBe(200)
        expect(deleted.body.deleted).toBe(true)

        const missing = await request(app, "GET", `/api/reports/${id}`)
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("REPORT_NOT_FOUND")

        const deleteMissing = await request(app, "DELETE", `/api/reports/${id}`)
        expect(deleteMissing.statusCode).toBe(404)
        expect(deleteMissing.body.errorCode).toBe("REPORT_NOT_FOUND")
    })

    it("transmet le corps au trigger d'un job nommé", async () => {
        await SchedulerManager.current.start()
        const app = createApp()

        const triggered = await request(
            app,
            "POST",
            "/api/scheduler/jobs/reports:generate/trigger",
            {format: "detail"},
        )

        expect(triggered.statusCode).toBe(200)
        expect(triggered.body.job).toBe("reports:generate")
        expect(triggered.body.result.format).toBe("detail")
        expect(SchedulerManager.current.getJob("reports:generate")?.runCount).toBeGreaterThanOrEqual(1)

        const invalid = await request(
            app,
            "POST",
            "/api/scheduler/jobs/reports:generate/trigger",
            {format: "csv"},
        )
        expect(invalid.statusCode).toBe(400)
        expect(invalid.body.errorCode).toBe("INVALID_REPORT_FORMAT")
    })

    it("expose la file, les jobs et le contrôle via HTTP", async () => {
        await SchedulerManager.current.start()
        const app = createApp()

        const queued = await request(app, "POST", "/api/reports", {format: "detail"})
        expect(queued.statusCode).toBe(202)
        expect(queued.body.data.name).toBe("reports:generate")
        expect(queued.body.data.queue).toBe("reports")

        await waitFor(() => reports().list().some((report) => report.format === "detail"))

        const list = await request(app, "GET", "/api/reports")
        expect(list.statusCode).toBe(200)
        expect(list.body.reports.some((report: any) => report.format === "detail")).toBe(true)

        const jobs = await request(app, "GET", "/api/scheduler/jobs")
        expect(jobs.statusCode).toBe(200)
        const names = jobs.body.jobs.map((job: any) => job.name)
        expect(names).toContain("reports:generate")
        expect(names).toContain("maintenance:heartbeat")

        const paused = await request(app, "POST", "/api/scheduler/jobs/maintenance:heartbeat/pause")
        expect(paused.statusCode).toBe(200)
        expect(paused.body.paused).toBe(true)

        const resumed = await request(app, "POST", "/api/scheduler/jobs/maintenance:heartbeat/resume")
        expect(resumed.statusCode).toBe(200)
        expect(resumed.body.paused).toBe(false)

        const triggered = await request(app, "POST", "/api/scheduler/jobs/maintenance:heartbeat/trigger")
        expect(triggered.statusCode).toBe(200)
        expect(triggered.body.job).toBe("maintenance:heartbeat")

        const runs = await request(app, "GET", "/api/reports/runs")
        expect(runs.body.runs.some((entry: any) => entry.job === "maintenance:heartbeat")).toBe(true)

        const missing = await request(app, "GET", "/api/scheduler/jobs/inconnu")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("JOB_NOT_FOUND")

        const pauseMissing = await request(app, "POST", "/api/scheduler/jobs/inconnu/pause")
        expect(pauseMissing.statusCode).toBe(404)
        expect(pauseMissing.body.errorCode).toBe("JOB_NOT_FOUND")

        const triggerMissing = await request(app, "POST", "/api/scheduler/jobs/inconnu/trigger")
        expect(triggerMissing.statusCode).toBe(404)
        expect(triggerMissing.body.errorCode).toBe("JOB_NOT_FOUND")
    })

    it("expose la forme exacte de l'état d'un job et son cycle pause/resume", async () => {
        const app = createApp()

        const initial = await request(app, "GET", "/api/scheduler/jobs/reports:generate")
        expect(initial.statusCode).toBe(200)
        expect(initial.body).toEqual({
            name: "reports:generate",
            type: "task",
            queue: "reports",
            running: 0,
            runCount: 0,
            failCount: 0,
            paused: false,
            enabled: true,
        })

        const paused = await request(app, "POST", "/api/scheduler/jobs/reports:generate/pause")
        expect(paused.body.paused).toBe(true)
        // Pausing suspends the trigger, it does not unregister the job.
        expect(paused.body.job.enabled).toBe(true)
        expect(paused.body.job.name).toBe("reports:generate")

        const resumed = await request(app, "POST", "/api/scheduler/jobs/reports:generate/resume")
        expect(resumed.body.paused).toBe(false)

        const generated = await request(app, "POST", "/api/reports/run", {format: "summary"})
        expect(generated.statusCode).toBe(201)

        const after = await request(app, "GET", "/api/scheduler/jobs/reports:generate")
        expect(after.body.runCount).toBe(1)
        expect(after.body.failCount).toBe(0)
        expect(after.body.running).toBe(0)
        // The manager keeps `lastRun` as a Date; JSON serialisation renders it
        // as an ISO string for real HTTP clients.
        expect(after.body.lastRun).toBeInstanceOf(Date)
    })

    it("annule un job et le retire du manager", async () => {
        const app = createApp()

        const cancelled = await request(app, "DELETE", "/api/scheduler/jobs/maintenance:warmup")
        expect(cancelled.statusCode).toBe(200)
        expect(cancelled.body).toEqual({
            cancelled: true,
            name: "maintenance:warmup",
            job: null,
        })

        // The job is gone: single lookup, listing and second cancel all agree.
        const gone = await request(app, "GET", "/api/scheduler/jobs/maintenance:warmup")
        expect(gone.statusCode).toBe(404)
        expect(gone.body.errorCode).toBe("JOB_NOT_FOUND")

        const jobs = await request(app, "GET", "/api/scheduler/jobs")
        const names = jobs.body.jobs.map((job: any) => job.name)
        expect(names).not.toContain("maintenance:warmup")
        expect(names).toContain("maintenance:heartbeat")

        const twice = await request(app, "DELETE", "/api/scheduler/jobs/maintenance:warmup")
        expect(twice.statusCode).toBe(404)
        expect(twice.body.errorCode).toBe("JOB_NOT_FOUND")

        const unknown = await request(app, "DELETE", "/api/scheduler/jobs/inconnu")
        expect(unknown.statusCode).toBe(404)
    })

    it("filtre et plafonne le journal des exécutions", async () => {
        const app = createApp()

        await request(app, "POST", "/api/reports/run", {format: "summary"})
        await request(app, "POST", "/api/reports/run", {format: "detail"})
        await request(app, "POST", "/api/scheduler/jobs/maintenance:heartbeat/trigger")

        const all = await request(app, "GET", "/api/reports/runs")
        expect(all.statusCode).toBe(200)
        expect(all.body.total).toBe(3)
        expect(all.body.filter).toBeNull()
        expect(all.body.runs).toHaveLength(3)

        const filtered = await request(app, "GET", "/api/reports/runs?job=reports:generate")
        expect(filtered.body.total).toBe(2)
        expect(filtered.body.filter).toBe("reports:generate")
        expect(filtered.body.runs.every((entry: any) => entry.job === "reports:generate")).toBe(true)

        // `limit` caps the page but `total` still counts every match.
        const capped = await request(app, "GET", "/api/reports/runs?job=reports:generate&limit=1")
        expect(capped.body.runs).toHaveLength(1)
        expect(capped.body.total).toBe(2)

        // A blank filter is ignored instead of matching nothing.
        const blank = await request(app, "GET", "/api/reports/runs?job=%20")
        expect(blank.body.total).toBe(3)
        expect(blank.body.filter).toBeNull()

        for (const limit of ["0", "101", "abc", "1.5"]) {
            const invalid = await request(app, "GET", `/api/reports/runs?limit=${limit}`)
            expect(invalid.statusCode).toBe(400)
            expect(invalid.body.errorCode).toBe("INVALID_RUN_LIMIT")
            expect(invalid.body.message).toBe("limit doit être un entier entre 1 et 100")
        }
    })

    it("ignore un second dispatch concurrent d'une tâche encore en cours", async () => {
        let release!: (value: string) => void
        const gate = new Promise<string>((resolve) => {
            release = resolve
        })

        @Scheduler({name: "test-singleton"})
        class SingletonScheduler {
            @Task("test:slow", {retries: 0})
            async slow(): Promise<string> {
                return await gate
            }
        }

        compileScheduler(SingletonScheduler)

        const first = SchedulerManager.current.dispatch("test:slow")
        await Bun.sleep(5)

        // `singleton` is the default: a running job refuses the second call.
        const second = await SchedulerManager.current.dispatch("test:slow")
        expect(second).toBeUndefined()

        release("done")
        expect(await first).toBe("done")
        expect(SchedulerManager.current.getJob("test:slow")?.runCount).toBe(1)
    })

    it("relaie l'erreur et compte l'échec après épuisement des retries", async () => {
        let attempts = 0

        @Scheduler({name: "test-failure"})
        class FailureScheduler {
            @Task("test:fail", {retries: 1, retryDelay: 1})
            async fail(): Promise<void> {
                attempts += 1
                throw new Error("boom")
            }
        }

        compileScheduler(FailureScheduler)

        await expect(SchedulerManager.current.dispatch("test:fail")).rejects.toThrow("boom")
        expect(attempts).toBe(2)

        const job = SchedulerManager.current.getJob("test:fail")!
        expect(job.runCount).toBe(1)
        expect(job.failCount).toBe(1)
        expect(job.running).toBe(0)
        expect(job.paused).toBe(false)
        expect(job.enabled).toBe(true)
        expect(job.lastError).toBeDefined()
        expect(job.lastError?.message).toBe("boom")
    })
})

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
    })
})

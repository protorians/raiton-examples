import {
    Body,
    Controllable,
    Delete,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Post,
    Query,
} from "raiton/framework"
import {SchedulerManager} from "raiton/core"
import {ReportsService} from "../reports/reports.service.ts"
import type {ReportFormat} from "../reports/report.types.ts"
import type {GenerateReportPayload} from "../schedulers/maintenance.scheduler.ts"

interface GenerateReportBody {
    format?: ReportFormat
}

/**
 * A plain TypeScript annotation is not enforced at runtime. The producer
 * validates the enum explicitly so an unknown format cannot reach the task
 * payload and be stored as a valid report.
 */
function readFormat(value: unknown): ReportFormat | undefined {
    if (value === undefined) return undefined
    if (value === "summary" || value === "detail") return value

    throw new HttpException(
        `Format inconnu : ${String(value)}`,
        HttpStatus.BAD_REQUEST,
        "INVALID_REPORT_FORMAT",
    )
}

const MAX_RUN_LIMIT = 100

/**
 * `limit` is a query string, so it arrives untyped. Only an integer inside
 * `1..100` is accepted; anything else is a client error rather than a silently
 * clamped value, which keeps pagination predictable.
 */
function readLimit(value: unknown): number | undefined {
    if (value === undefined) return undefined

    const text = typeof value === "string" ? value.trim() : ""
    const parsed = Number(text)
    if (!text || !Number.isInteger(parsed) || parsed < 1 || parsed > MAX_RUN_LIMIT) {
        throw new HttpException(
            `limit doit être un entier entre 1 et ${MAX_RUN_LIMIT}`,
            HttpStatus.BAD_REQUEST,
            "INVALID_RUN_LIMIT",
        )
    }

    return parsed
}

function readFilter(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

@Controllable("/reports")
export class ReportsController {
    constructor(@Inject(ReportsService) private readonly reports: ReportsService) {
    }

    @Get("/")
    list() {
        return {reports: this.reports.list()}
    }

    /**
     * `GET /api/reports/runs?job=<name>&limit=<1..100>`
     *
     * The journal is filtered server-side: `job` keeps the entries of a single
     * job, `limit` caps the page. `total` counts every matching entry *before*
     * the limit, so a client can detect that more runs exist.
     */
    @Get("/runs")
    runs(@Query("job") job?: string, @Query("limit") limit?: string) {
        const jobFilter = readFilter(job)
        const cap = readLimit(limit)

        const matches = jobFilter
            ? this.reports.runLog().filter((entry) => entry.job === jobFilter)
            : this.reports.runLog()

        return {
            runs: cap === undefined ? matches : matches.slice(0, cap),
            total: matches.length,
            filter: jobFilter ?? null,
        }
    }

    /**
     * Declared after `/runs` on purpose: the static route must win over `/:id`
     * so `GET /api/reports/runs` never resolves to a report id.
     */
    @Get("/:id")
    report(@Param("id") id: string) {
        const report = this.reports.find(id)
        if (!report) {
            throw new HttpException(`Rapport introuvable : ${id}`, HttpStatus.NOT_FOUND, "REPORT_NOT_FOUND")
        }
        return report
    }

    @Delete("/:id")
    remove(@Param("id") id: string) {
        if (!this.reports.remove(id)) {
            throw new HttpException(`Rapport introuvable : ${id}`, HttpStatus.NOT_FOUND, "REPORT_NOT_FOUND")
        }
        return {deleted: true, id}
    }

    /**
     * Producteur : la tâche est poussée dans la file `reports`. Le worker
     * `@Task(..., {consume: true})` la récupère de façon asynchrone.
     */
    @Post("/")
    async enqueue(@Body() input: GenerateReportBody = {}) {
        const invocation = await SchedulerManager.current.enqueue(
            "reports:generate",
            {format: readFormat(input.format) ?? "summary"} satisfies GenerateReportPayload,
        )

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: {
                id: invocation.id,
                name: invocation.name,
                queue: invocation.queue,
                trigger: invocation.trigger,
                scheduledAt: invocation.scheduledAt.toISOString(),
            },
        }
    }

    /**
     * Consommateur immédiat : `dispatch` exécute le handler dans le processus,
     * sans passer par la file. Pratique pour un bouton « générer maintenant ».
     */
    @Post("/run")
    async run(@Body() input: GenerateReportBody = {}) {
        const report = await SchedulerManager.current.dispatch(
            "reports:generate",
            {format: readFormat(input.format) ?? "summary"} satisfies GenerateReportPayload,
        )

        return {
            statusCode: HttpStatus.CREATED,
            data: report,
        }
    }
}

@Controllable("/scheduler")
export class SchedulerController {
    @Get("/jobs")
    jobs() {
        return {jobs: SchedulerManager.current.getJobs()}
    }

    @Get("/jobs/:name")
    job(@Param("name") name: string) {
        const job = SchedulerManager.current.getJob(name)
        if (!job) throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        return job
    }

    @Post("/jobs/:name/pause")
    pause(@Param("name") name: string) {
        if (!SchedulerManager.current.has(name)) {
            throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        SchedulerManager.current.pause(name)
        return {paused: true, job: SchedulerManager.current.getJob(name)}
    }

    @Post("/jobs/:name/resume")
    resume(@Param("name") name: string) {
        if (!SchedulerManager.current.has(name)) {
            throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        SchedulerManager.current.resume(name)
        return {paused: false, job: SchedulerManager.current.getJob(name)}
    }

    /**
     * `DELETE /api/scheduler/jobs/:name`
     *
     * Cancelling removes the job from the manager: it disappears from
     * `GET /jobs`, any pending timer stops and a second DELETE is a `404`.
     * `SchedulerManager.cancel` returns a boolean; it is only called after the
     * existence check so the route reports the precise reason.
     */
    @Delete("/jobs/:name")
    cancel(@Param("name") name: string) {
        if (!SchedulerManager.current.has(name)) {
            throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }

        SchedulerManager.current.cancel(name)

        return {cancelled: true, name, job: SchedulerManager.current.getJob(name) ?? null}
    }

    /**
     * `SchedulerManager.trigger` accepts a payload. Forwarding the body lets an
     * operator trigger `reports:generate` with `{format: "detail"}` without
     * going through the queue, while cron/interval jobs ignore it.
     */
    @Post("/jobs/:name/trigger")
    async trigger(@Param("name") name: string, @Body() input: GenerateReportBody = {}) {
        if (!SchedulerManager.current.has(name)) {
            throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }

        const format = readFormat(input.format)
        const result = await SchedulerManager.current.trigger(
            name,
            format ? {format} satisfies GenerateReportPayload : undefined,
        )
        return {job: name, result: result ?? null}
    }
}

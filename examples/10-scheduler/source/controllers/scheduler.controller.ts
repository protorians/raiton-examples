import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Post,
} from "raiton/framework"
import {SchedulerManager} from "raiton/core"
import {ReportsService} from "../reports/reports.service.ts"
import type {ReportFormat} from "../reports/report.types.ts"
import type {GenerateReportPayload} from "../schedulers/maintenance.scheduler.ts"

interface GenerateReportBody {
    format?: ReportFormat
}

@Controllable("/reports")
export class ReportsController {
    constructor(@Inject(ReportsService) private readonly reports: ReportsService) {
    }

    @Get("/")
    list() {
        return {reports: this.reports.list()}
    }

    @Get("/runs")
    runs() {
        return {runs: this.reports.runLog()}
    }

    /**
     * Producteur : la tâche est poussée dans la file `reports`. Le worker
     * `@Task(..., {consume: true})` la récupère de façon asynchrone.
     */
    @Post("/")
    async enqueue(@Body() input: GenerateReportBody = {}) {
        const invocation = await SchedulerManager.current.enqueue(
            "reports:generate",
            {format: input.format ?? "summary"} satisfies GenerateReportPayload,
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
            {format: input.format ?? "summary"} satisfies GenerateReportPayload,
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

    @Post("/jobs/:name/trigger")
    async trigger(@Param("name") name: string) {
        if (!SchedulerManager.current.has(name)) {
            throw new HttpException(`Job introuvable : ${name}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }

        const result = await SchedulerManager.current.trigger(name)
        return {job: name, result: result ?? null}
    }
}

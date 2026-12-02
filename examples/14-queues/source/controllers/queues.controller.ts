import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Post,
    Query,
} from "raiton/framework"
import {QueueManager} from "raiton/core"
import type {JobStatus} from "raiton/types"
import type {ReportPayload, SignupInput} from "../jobs/job.types.ts"
import {ReportService} from "../jobs/report.service.ts"

const QUEUES = new Set(["emails", "reports"])

function queueService(name: string) {
    if (!QUEUES.has(name)) {
        throw new HttpException(`File inconnue : ${name}`, HttpStatus.NOT_FOUND, "QUEUE_NOT_FOUND")
    }
    return QueueManager.current.service(name)
}

@Controllable("/queues")
export class QueuesController {
    @Get("/")
    list() {
        return {
            queues: [...QUEUES].map((name) => ({
                name,
                config: QueueManager.current.queueConfig(name),
            })),
        }
    }

    @Get("/:name/counts")
    async counts(@Param("name") name: string) {
        return queueService(name).counts()
    }

    @Get("/:name/jobs")
    async jobs(
        @Param("name") name: string,
        @Query("status") status?: JobStatus,
    ) {
        return {jobs: await queueService(name).list(status)}
    }

    @Get("/:name/jobs/:id")
    async job(@Param("name") name: string, @Param("id") id: string) {
        const job = await queueService(name).getJob(id)
        if (!job) {
            throw new HttpException(`Job introuvable : ${id}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        return job
    }

    @Post("/:name/drain")
    async drain(@Param("name") name: string) {
        await queueService(name).drain()
        return {drained: true, counts: await queueService(name).counts()}
    }

    @Post("/:name/pause")
    async pause(@Param("name") name: string) {
        await queueService(name).pause()
        return {paused: true}
    }

    @Post("/:name/resume")
    async resume(@Param("name") name: string) {
        await queueService(name).resume()
        return {paused: false}
    }
}

@Controllable("/reports")
export class ReportsQueueController {
    constructor(@Inject(ReportService) private readonly reports: ReportService) {
    }

    @Get("/")
    list() {
        return {reports: this.reports.list(), failures: this.reports.failureLog()}
    }

    @Post("/")
    async request(@Body() input: Partial<ReportPayload> = {}) {
        const payload: ReportPayload = {
            userId: String(input.userId ?? "user_demo"),
            ...(input.fail ? {fail: true} : {}),
        }

        const job = await QueueManager.current.service("reports").add(
            "build-report",
            payload,
            {
                attempts: 2,
                backoff: {type: "fixed", delay: 10},
            },
        )

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: {id: job.id, name: job.name, queue: job.queue, status: job.status},
        }
    }
}

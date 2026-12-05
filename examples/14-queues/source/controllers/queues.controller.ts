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
import {QueueManager} from "raiton/core"
import type {JobStatus} from "raiton/types"
import type {ReportPayload, SignupInput} from "../jobs/job.types.ts"
import {ReportService} from "../jobs/report.service.ts"

const QUEUES = new Set(["emails", "reports"])

/** Statuts acceptés par `GET /queues/:name/jobs?status=…`. */
const JOB_STATUSES: JobStatus[] = [
    "waiting",
    "delayed",
    "active",
    "completed",
    "failed",
    "paused",
    "stalled",
    "unknown",
]

function queueService(name: string) {
    if (!QUEUES.has(name)) {
        throw new HttpException(`File inconnue : ${name}`, HttpStatus.NOT_FOUND, "QUEUE_NOT_FOUND")
    }
    return QueueManager.current.service(name)
}

/**
 * A status filter is accepted only when it is a known `JobStatus`; anything
 * else is a client error rather than an empty list, which would hide a typo.
 */
function jobStatusFilter(status?: string): JobStatus | undefined {
    if (status === undefined || status === "") return undefined
    if (!JOB_STATUSES.includes(status as JobStatus)) {
        throw new HttpException(
            `Statut inconnu : ${status}`,
            HttpStatus.BAD_REQUEST,
            "QUEUE_STATUS_INVALID",
        )
    }
    return status as JobStatus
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

    @Get("/health")
    async health() {
        return QueueManager.current.health()
    }

    @Get("/:name/counts")
    async counts(@Param("name") name: string) {
        return queueService(name).counts()
    }

    @Get("/:name/jobs")
    async jobs(
        @Param("name") name: string,
        @Query("status") status?: string,
    ) {
        return {jobs: await queueService(name).list(jobStatusFilter(status))}
    }

    @Get("/:name/jobs/:id")
    async job(@Param("name") name: string, @Param("id") id: string) {
        const job = await queueService(name).getJob(id)
        if (!job) {
            throw new HttpException(`Job introuvable : ${id}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        return job
    }

    /**
     * Requeue a failed job. The memory backend resets `attemptsMade`; retrying
     * a job that is not failed returns `false`, so the route answers 409
     * instead of pretending the job was requeued.
     */
    @Post("/:name/jobs/:id/retry")
    async retry(@Param("name") name: string, @Param("id") id: string) {
        const service = queueService(name)
        const job = await service.getJob(id)
        if (!job) {
            throw new HttpException(`Job introuvable : ${id}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        if (job.status !== "failed") {
            throw new HttpException(
                `Le job ${id} n'est pas en échec (${job.status})`,
                HttpStatus.CONFLICT,
                "JOB_NOT_RETRYABLE",
            )
        }

        return {retried: await service.retry(id), id}
    }

    /**
     * Remove a job from the queue history. Deleting an active job is supported
     * by the backend, but the worker still owns the in-flight execution.
     */
    @Delete("/:name/jobs/:id")
    async remove(@Param("name") name: string, @Param("id") id: string) {
        const removed = await queueService(name).remove(id)
        if (!removed) {
            throw new HttpException(`Job introuvable : ${id}`, HttpStatus.NOT_FOUND, "JOB_NOT_FOUND")
        }
        return {removed: true, id}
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

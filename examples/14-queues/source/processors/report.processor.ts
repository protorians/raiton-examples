import {Inject} from "raiton/framework"
import {OnWorkerEvent, Process, Processor, QUEUE_PROCESSOR_METADATA} from "raiton/queues"
import type {JobInterface} from "raiton/types"
import type {ReportPayload} from "../jobs/job.types.ts"
import {ReportService} from "../jobs/report.service.ts"

/**
 * Même contournement que `EmailProcessor` : métadonnées créées dans un bloc
 * static avant l'application des décorateurs de méthode.
 */
@Processor("reports", {concurrency: 1})
export class ReportProcessor {
    static {
        const metadata = {name: "ReportProcessor", queue: "reports", processes: [], events: []}
        Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, this)
        Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, this.prototype)
    }

    constructor(@Inject(ReportService) private readonly reports: ReportService) {
    }

    @Process("build-report")
    build(job: JobInterface<ReportPayload>) {
        if (job.data.fail) {
            throw new Error(`Rapport impossible pour ${job.data.userId}`)
        }

        return this.reports.generate(job.data, job.id)
    }

    @OnWorkerEvent("failed")
    failed(job: JobInterface, error?: Error): void {
        this.reports.recordFailure(job?.id, error?.message ?? "unknown error")
    }
}

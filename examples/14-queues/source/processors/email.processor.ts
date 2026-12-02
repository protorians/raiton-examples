import {Inject} from "raiton/framework"
import {
    OnWorkerEvent,
    Process,
    Processor,
    QUEUE_PROCESSOR_METADATA,
} from "raiton/queues"
import type {JobInterface} from "raiton/types"
import {EmailService} from "../jobs/email.service.ts"
import type {ReceiptEmailPayload, WelcomeEmailPayload} from "../jobs/job.types.ts"

/**
 * Processor découvert comme artifact. Le runtime démarre un worker par
 * processor enregistré (`bull.enabled` + `QueueManager.start()`).
 *
 * Le bloc `static` est un contournement de la bêta épinglée : les décorateurs
 * de méthode s'exécutent avant le décorateur de classe, alors que ce dernier
 * crée les métadonnées. Sans ce bloc, `@Process` tente d'écrire sur
 * `prototype.prototype`. Il pressème les métadonnées sur le constructeur et le
 * prototype, puis `@Processor` les réutilise.
 */
@Processor("emails", {concurrency: 2})
export class EmailProcessor {
    static {
        const metadata = {name: "EmailProcessor", queue: "emails", processes: [], events: []}
        Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, this)
        Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, this.prototype)
    }

    constructor(@Inject(EmailService) private readonly emails: EmailService) {
    }

    @Process("send-welcome")
    welcome(job: JobInterface<WelcomeEmailPayload>) {
        const email = this.emails.send(job.data.email, "welcome")
        return {emailId: email.id, userId: job.data.userId}
    }

    @Process("send-receipt")
    receipt(job: JobInterface<ReceiptEmailPayload>) {
        const email = this.emails.send(job.data.email, `receipt:${job.data.amount}`)
        return {emailId: email.id}
    }

    @OnWorkerEvent("completed")
    completed(job: JobInterface): void {
        this.emails.record("completed", job.id, job.name)
    }

    @OnWorkerEvent("failed")
    failed(job: JobInterface, error?: Error): void {
        this.emails.record("failed", job?.id, job?.name, error?.message)
    }
}

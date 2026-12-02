import {LifetimeEnum} from "@protorians/core"
import {Inject, Injectable} from "raiton/framework"
import {
    InjectQueue,
} from "raiton/queues"
import type {QueueService} from "raiton/core"
import type {JobInterface} from "raiton/types"
import {EmailService} from "./email.service.ts"
import type {SignupInput, WelcomeEmailPayload} from "./job.types.ts"

export interface SignupResult {
    userId: string
    email: string
    name: string
    job: JobInterface<WelcomeEmailPayload>
}

/**
 * Producteur : le service HTTP n'attend pas l'envoi de l'email. Il pousse un
 * job et renvoie immédiatement l'identifiant de la tâche.
 *
 * `@InjectQueue("emails")` résout le `QueueService` partagé avec le worker.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class SignupService {
    constructor(
        @Inject(EmailService) private readonly emails: EmailService,
        @InjectQueue("emails") private readonly queue: QueueService<WelcomeEmailPayload>,
    ) {
    }

    async signup(input: SignupInput): Promise<SignupResult> {
        const userId = crypto.randomUUID()
        const email = String(input.email ?? "").trim()
        const name = String(input.name ?? "").trim()

        const payload: WelcomeEmailPayload = {userId, email, name}

        const job = await this.queue.add("send-welcome", payload, {
            jobId: `welcome:${userId}`,
            attempts: 3,
            backoff: {type: "fixed", delay: 50},
            metadata: {source: "signup"},
        })

        // Trace applicative synchrone, distincte du traitement du job.
        this.emails.record("enqueued", job.id, job.name)

        return {userId, email, name, job}
    }
}

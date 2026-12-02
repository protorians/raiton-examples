import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

export interface SentEmail {
    id: string
    to: string
    template: string
    at: string
}

export interface MailEvent {
    event: string
    jobId?: string
    jobName?: string
    error?: string
    at: string
}

/**
 * Transport email factice. Les processors y écrivent ; les routes HTTP et les
 * tests lisent le résultat. En production, injectez un vrai client SMTP.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class EmailService {
    private readonly emails: SentEmail[] = []
    private readonly events: MailEvent[] = []

    send(to: string, template: string): SentEmail {
        const email: SentEmail = {
            id: crypto.randomUUID(),
            to,
            template,
            at: new Date().toISOString(),
        }

        this.emails.push(email)
        if (this.emails.length > 100) this.emails.shift()
        return email
    }

    record(event: string, jobId?: string, jobName?: string, error?: string): void {
        this.events.push({event, jobId, jobName, error, at: new Date().toISOString()})
        if (this.events.length > 100) this.events.shift()
    }

    sent(): SentEmail[] {
        return [...this.emails].reverse()
    }

    eventLog(): MailEvent[] {
        return [...this.events].reverse()
    }

    clear(): void {
        this.emails.length = 0
        this.events.length = 0
    }
}

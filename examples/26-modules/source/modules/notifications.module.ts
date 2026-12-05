import {defineModule} from "raiton/framework"
import type {ModuleAdapter, ModuleContext, ModuleHealth} from "raiton/types"

export type NotificationsOptions = {
    from?: string
}

export interface SentNotification {
    channel: "email" | "sms"
    to: string
    message: string
    at: string
}

/**
 * Adaptateur mémoire : le module possède son contrat de persistance et
 * l'adaptateur reste remplaçable (SMTP, Twilio, KMS, base de données…).
 */
export class MemoryNotificationsAdapter implements ModuleAdapter {
    readonly name = "memory"
    readonly sent: SentNotification[] = []

    constructor(private readonly from: string) {
    }

    send(channel: SentNotification["channel"], to: string, message: string): SentNotification {
        const notification: SentNotification = {
            channel,
            to,
            message,
            at: new Date().toISOString(),
        }
        this.sent.push(notification)
        return notification
    }

    health(): ModuleHealth {
        return {
            status: "ok",
            details: {from: this.from, sent: this.sent.length},
        }
    }

    close(): void {
        this.sent.length = 0
    }
}

/**
 * Module fonctionnel : capacités, adaptateur, service exposé et health-check.
 *
 * `sms` déclare `email` comme prérequis : une sélection `["sms"]` active donc
 * automatiquement `email`. Désactiver `email` tout en activant `sms` échoue au
 * démarrage avec `MODULE_CAPABILITY_MISSING`.
 */
export const notificationsModule = defineModule<{options: NotificationsOptions}>({
    name: "notifications",
    version: "0.1.0",
    description: "Notifications email et SMS en mémoire",
    capabilities: [
        {name: "email", default: true},
        {name: "sms", requires: ["email"]},
    ],
    provides: ["notifications:service"],
    adapter: {
        name: "memory",
        create: (context) => new MemoryNotificationsAdapter(
            String(context.config.options?.from ?? "noreply@example.com"),
        ),
    },
    setup: (context: ModuleContext<{options: NotificationsOptions}>) => {
        const adapter = context.services.get<MemoryNotificationsAdapter>("notifications:adapter")
        if (adapter) context.services.set("notifications:service", adapter)
    },
    health: (context) => {
        const adapter = context.services.get<MemoryNotificationsAdapter>("notifications:adapter")
        return adapter?.health() ?? {status: "degraded", message: "Adapter missing"}
    },
})

import {
    HttpStatus,
    OnSocketConnect,
    OnSocketEvent,
    OnSocketMessage,
    RaitonResponses,
    Socket,
} from "raiton/framework"

interface TopicInput {
    topic?: string
}

/**
 * Second namespace, volontairement minimal : il montre qu'une application peut
 * exposer plusieurs sockets, chacun avec ses propres handlers et son propre
 * état transiente (les abonnements ci-dessous appartiennent au client).
 */
@Socket("/notifications")
export class NotificationsSocket {
    private readonly topics = new Set<string>()
    private connectedAt?: string

    @OnSocketConnect()
    connect(): void {
        this.connectedAt = new Date().toISOString()
    }

    @OnSocketMessage("status")
    status() {
        return RaitonResponses("Notification status", {
            connectedAt: this.connectedAt ?? null,
            topics: [...this.topics].sort(),
        }, HttpStatus.OK)
    }

    @OnSocketEvent("subscribe")
    subscribe(payload: TopicInput = {}) {
        const topic = readTopic(payload.topic)
        if (!topic) return RaitonResponses("topic is required", null, HttpStatus.BAD_REQUEST)

        this.topics.add(topic)

        return RaitonResponses(`Subscribed to ${topic}`, {
            topics: [...this.topics].sort(),
        }, HttpStatus.OK)
    }

    @OnSocketEvent("unsubscribe")
    unsubscribe(payload: TopicInput = {}) {
        const topic = readTopic(payload.topic)
        if (!topic) return RaitonResponses("topic is required", null, HttpStatus.BAD_REQUEST)

        this.topics.delete(topic)

        return RaitonResponses(`Unsubscribed from ${topic}`, {
            topics: [...this.topics].sort(),
        }, HttpStatus.OK)
    }

    /**
     * `reset` is intentionally idempotent: resetting an already empty set still
     * returns `200`, which lets a reconnecting client clean up unconditionally.
     */
    @OnSocketEvent("reset")
    reset() {
        this.topics.clear()

        return RaitonResponses("Subscriptions cleared", {
            topics: [],
        }, HttpStatus.OK)
    }
}

function readTopic(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

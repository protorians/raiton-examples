import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {UserRegisteredPayload} from "../events/user-registered.event.ts"
import type {TimelineEntry, UserView} from "./user.types.ts"

/**
 * Projection de lecture (read model) maintenue par les subscribers. En
 * production, cette projection serait une table SQL ou un cache ; ici, une
 * `Map` suffit pour rendre l'état observable via HTTP.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class UserProjection {
    private readonly users = new Map<string, UserView>()

    register(payload: UserRegisteredPayload): UserView {
        const user: UserView = {
            id: payload.userId,
            email: payload.email,
            name: payload.name,
            plan: payload.plan,
            registeredAt: new Date().toISOString(),
            welcomeEmailQueued: false,
            timeline: [],
        }

        this.users.set(user.id, user)
        return user
    }

    find(id: string): UserView | undefined {
        return this.users.get(id)
    }

    /**
     * Email lookup used to enforce uniqueness before a new event is published.
     * The comparison is case-insensitive, so `Ada@Example.com` and
     * `ada@example.com` designate the same inbox.
     */
    findByEmail(email: string): UserView | undefined {
        const needle = email.trim().toLowerCase()
        for (const user of this.users.values()) {
            if (user.email.toLowerCase() === needle) return user
        }
        return undefined
    }

    all(): UserView[] {
        return [...this.users.values()].sort((left, right) => left.registeredAt.localeCompare(right.registeredAt))
    }

    appendTimeline(id: string, entry: TimelineEntry): void {
        const user = this.users.get(id)
        if (user) user.timeline.push(entry)
    }

    markWelcomeEmailQueued(id: string): void {
        const user = this.users.get(id)
        if (user) user.welcomeEmailQueued = true
    }

    clear(): void {
        this.users.clear()
    }
}

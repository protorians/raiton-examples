import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

export interface AnalyticsEvent {
    id: string
    name: string
    props: Record<string, unknown>
    at: string
}

/**
 * Service partagé par le plugin parent et le sous-plugin de routes.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class AnalyticsService {
    private readonly events: AnalyticsEvent[] = []
    private readonly visits: Array<{method: string; path: string; at: string}> = []

    track(name: string, props: Record<string, unknown> = {}): AnalyticsEvent {
        const event: AnalyticsEvent = {
            id: crypto.randomUUID(),
            name,
            props,
            at: new Date().toISOString(),
        }

        this.events.push(event)
        if (this.events.length > 100) this.events.shift()
        return event
    }

    visit(method: string, path: string): void {
        this.visits.push({method, path, at: new Date().toISOString()})
        if (this.visits.length > 100) this.visits.shift()
    }

    /**
     * Journal read used by `GET /analytics/events`. `name` keeps a single event
     * type, `limit` caps the page; `total` counts the matches before the cap so
     * a client can detect that more events exist. Entries are newest first.
     */
    list(name?: string, limit?: number): {events: AnalyticsEvent[]; total: number} {
        const matches = name
            ? this.events.filter((event) => event.name === name)
            : [...this.events]

        const newestFirst = matches.reverse()

        return {
            events: limit === undefined ? newestFirst : newestFirst.slice(0, limit),
            total: matches.length,
        }
    }

    summary() {
        const names: Record<string, number> = {}
        for (const event of this.events) names[event.name] = (names[event.name] ?? 0) + 1

        return {
            visits: this.visits.length,
            events: this.events.length,
            names,
            recentEvents: this.events.slice(-10).reverse(),
        }
    }

    clear(): void {
        this.events.length = 0
        this.visits.length = 0
    }
}

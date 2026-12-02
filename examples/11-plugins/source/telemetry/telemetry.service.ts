import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {ContextInterface} from "raiton/types"

export interface RequestObservation {
    requestId?: string
    method: string
    path: string
    statusCode: number
    durationMs: number
    at: string
}

/**
 * Service injecté dans le plugin. Il conserve un historique borné des
 * requêtes observées par les hooks `onRequest` / `onResponse`.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class TelemetryService {
    private readonly observations: RequestObservation[] = []

    begin(context: ContextInterface): void {
        context.state.telemetryStartedAt = performance.now()
    }

    finish(context: ContextInterface): void {
        const startedAt = context.state.telemetryStartedAt
        if (typeof startedAt !== "number") return

        const url = context.state.url instanceof URL
            ? context.state.url
            : new URL(context.req.url, "http://localhost")

        this.observations.push({
            requestId: context.state.requestId,
            method: context.req.method,
            path: url.pathname,
            statusCode: Number(context.state.responseStatus ?? 200),
            durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
            at: new Date().toISOString(),
        })

        if (this.observations.length > 100) this.observations.shift()
    }

    summary() {
        const total = this.observations.length
        const averageMs = total === 0
            ? 0
            : Math.round(
                (this.observations.reduce((sum, entry) => sum + entry.durationMs, 0) / total) * 100,
            ) / 100

        const byStatus: Record<string, number> = {}
        for (const entry of this.observations) {
            const key = String(entry.statusCode)
            byStatus[key] = (byStatus[key] ?? 0) + 1
        }

        return {
            total,
            averageMs,
            byStatus,
            recent: this.observations.slice(-10).reverse(),
        }
    }

    clear(): void {
        this.observations.length = 0
    }
}

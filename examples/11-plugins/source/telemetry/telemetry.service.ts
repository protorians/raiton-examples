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

        // The framework writes the final status through `reply.status`, so a
        // hook can only observe it by wrapping that method. Without this, a
        // framework-level `404`/`405` (which never reaches a handler) would be
        // counted as `200`. The debug collector uses the same technique.
        const reply = context.reply as ContextInterface["reply"] & {statusCode?: number}
        const original = reply.status.bind(reply)
        reply.status = (code: number) => {
            context.state.telemetryStatus = code
            return original(code)
        }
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
            // `responseStatus` is set by the framework debug layer; the wrapped
            // `reply.status` covers the regular path (handlers and errors).
            statusCode: Number(context.state.responseStatus ?? context.state.telemetryStatus ?? 200),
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

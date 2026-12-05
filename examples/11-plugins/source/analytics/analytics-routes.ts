import {Inject, Plugin} from "raiton/framework"
import {HttpMethod} from "raiton/framework"
import type {PluginScope} from "raiton/core"
import type {ContextInterface} from "raiton/types"
import {AnalyticsService} from "../analytics/analytics.service.ts"

interface TrackBody {
    name?: string
    props?: Record<string, unknown>
}

const MAX_EVENT_LIMIT = 100

function readQuery(context: ContextInterface): URL {
    return context.state.url instanceof URL
        ? context.state.url
        : new URL(context.req.url, "http://localhost")
}

/**
 * `limit` arrives as a string. Only an integer inside `1..100` is accepted, so
 * a typo is reported instead of silently returning a wrong page.
 */
function readLimit(value: string | null): number | undefined {
    if (value === null) return undefined

    const text = value.trim()
    const parsed = Number(text)
    if (!text || !Number.isInteger(parsed) || parsed < 1 || parsed > MAX_EVENT_LIMIT) {
        return undefined
    }

    return parsed
}

/**
 * Sous-plugin : ce fichier ne porte pas le suffixe `.plugin.ts`, il est donc
 * monté explicitement par `AnalyticsPlugin` via `scope.register(...)`.
 */
@Plugin({name: "analytics-routes"})
export class AnalyticsRoutesPlugin {
    constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {
    }

    setup(scope: PluginScope): void {
        scope.get("/analytics/summary", () => this.analytics.summary())

        /**
         * `GET /analytics/events?name=<event>&limit=<1..100>`
         *
         * Plugin routes receive the raw context, so the query string is parsed
         * here. An invalid `limit` is refused with the same envelope as the
         * `POST` validation so clients only handle one error shape.
         */
        scope.get("/analytics/events", (context: ContextInterface) => {
            const url = readQuery(context)
            const name = url.searchParams.get("name")?.trim() || undefined
            const rawLimit = url.searchParams.get("limit")
            const limit = readLimit(rawLimit)

            if (rawLimit !== null && limit === undefined) {
                return {
                    statusCode: 400,
                    error: true,
                    message: `limit must be an integer between 1 and ${MAX_EVENT_LIMIT}`,
                    errorCode: "VALIDATION_ERROR",
                }
            }

            const {events, total} = this.analytics.list(name, limit)

            return {
                statusCode: 200,
                data: {events, total, name: name ?? null},
            }
        })

        scope.route(HttpMethod.POST, "/analytics/events", (context: ContextInterface) => {
            const body = (context.req.body ?? {}) as TrackBody

            if (typeof body.name !== "string" || body.name.trim().length === 0) {
                return {
                    statusCode: 400,
                    error: true,
                    message: "name is required",
                    errorCode: "VALIDATION_ERROR",
                }
            }

            return {
                statusCode: 201,
                data: this.analytics.track(body.name.trim(), body.props ?? {}),
            }
        })
    }
}

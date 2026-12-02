import {Inject, Plugin} from "raiton/framework"
import {HttpMethod} from "raiton/framework"
import type {PluginScope} from "raiton/core"
import type {ContextInterface} from "raiton/types"
import {AnalyticsService} from "../analytics/analytics.service.ts"

interface TrackBody {
    name?: string
    props?: Record<string, unknown>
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

import {Inject, Plugin} from "raiton/framework"
import type {PluginScope} from "raiton/core"
import type {ContextInterface} from "raiton/types"
import {AnalyticsRoutesPlugin} from "../analytics/analytics-routes.ts"
import {AnalyticsService} from "../analytics/analytics.service.ts"

/**
 * Plugin parent : il ajoute un hook global puis compose un scope enfant avec
 * `scope.register(...)`. Les deux scopes partagent le même routeur, la même
 * pile de middlewares et les mêmes hooks.
 */
@Plugin({name: "analytics"})
export class AnalyticsPlugin {
    constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {
    }

    setup(scope: PluginScope): void {
        scope.addHook("onRequest", (context: ContextInterface) => {
            const url = context.state.url instanceof URL
                ? context.state.url
                : new URL(context.req.url, "http://localhost")
            this.analytics.visit(context.req.method, url.pathname)
        })

        scope.register(AnalyticsRoutesPlugin)
    }
}

import {Inject, Plugin} from "raiton/framework"
import type {PluginScope} from "raiton/core"
import type {ContextInterface, MiddlewareParametersInterface} from "raiton/types"
import {TelemetryService} from "../telemetry/telemetry.service.ts"

/**
 * Plugin découvert automatiquement grâce au suffixe `.plugin.ts`.
 *
 * Il combine les trois surfaces d'un `PluginScope` :
 * - `addHook` : cycle de vie de la requête (`onRequest` / `onResponse`) ;
 * - `use` : middleware global ;
 * - `get` : route propre au plugin.
 */
@Plugin({name: "telemetry"})
export class TelemetryPlugin {
    constructor(@Inject(TelemetryService) private readonly telemetry: TelemetryService) {
    }

    setup(scope: PluginScope): void {
        scope.addHook("onRequest", (context: ContextInterface) => {
            this.telemetry.begin(context)
        })

        scope.addHook("onResponse", (context: ContextInterface) => {
            this.telemetry.finish(context)
        })

        scope.use(async ({context, next}: MiddlewareParametersInterface) => {
            context.state.telemetry = true
            await next()
            context.reply.header("x-telemetry", "on")
        })

        scope.get("/telemetry/summary", () => this.telemetry.summary())
    }
}

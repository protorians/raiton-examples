import {Inject, Plugin} from "raiton/framework"
import type {PluginScope} from "raiton/core"
import type {ContextInterface} from "raiton/types"
import {HookAuditService} from "../audit/hook-audit.service.ts"

/**
 * Hook de cycle de vie : il s'exécute une fois par requête, autour du routage
 * et de la réponse. Contrairement aux hooks d'artefacts, il couvre aussi les
 * 404, 405 et les erreurs.
 */
@Plugin({name: "lifecycle-audit"})
export class LifecycleAuditPlugin {
    constructor(@Inject(HookAuditService) private readonly audit: HookAuditService) {
    }

    setup(scope: PluginScope): void {
        scope.addHook("onRequest", (context: ContextInterface) => {
            this.audit.record("lifecycle:onRequest", context.req.method)
        })

        scope.addHook("onResponse", (context: ContextInterface) => {
            this.audit.record("lifecycle:onResponse", context.state.responseStatus ?? 200)
        })
    }
}

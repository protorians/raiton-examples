import {definePlugin} from "raiton/core"
import type {ContextInterface} from "raiton/types"
import {bridgeTrail} from "../bridge/trail.ts"

/**
 * Plugin fonctionnel monté par `{plugin: localAuditPlugin}`.
 *
 * Le fichier ne suit pas le suffixe `.plugin.ts` : sans le descripteur du
 * bridge, le scanner ne le découvrirait pas. Le plugin garde son propre scope
 * (route + hook de cycle de vie).
 */
export const localAuditPlugin = definePlugin((scope) => {
    scope.get("/bridge/plugin-audit", () => ({
        plugin: "local-audit",
        mountedBy: "source/artifacts.bridge.ts",
    }))

    scope.addHook("onResponse", (context: ContextInterface) => {
        bridgeTrail.record("plugin:onResponse", context.req.method)
    })
}, "local-audit")

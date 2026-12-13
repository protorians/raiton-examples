import {defineArtifactBridge} from "raiton/core"
import {internalPlugin, secureInternalPlugin} from "./plugins/internal-routes.ts"

/**
 * Bridge local du projet.
 *
 * `internal-routes.ts` ne porte pas le suffixe `.plugin.ts` : le scan ne le
 * découvre pas. Les deux plugins fonctionnels sont donc montés ici, à la place
 * des `app.register(...)` de `main.ts`.
 *
 * Les plugins décorés (`*.plugin.ts`) restent découverts par le scan et
 * `AnalyticsRoutesPlugin` reste composé par `AnalyticsPlugin` avec
 * `scope.register(...)` : le bridge ne remplace pas la composition.
 */
export default defineArtifactBridge({
    artifacts: [
        {plugin: internalPlugin, name: "internal"},
        {plugin: secureInternalPlugin, name: "internal-secure"},
    ],
})

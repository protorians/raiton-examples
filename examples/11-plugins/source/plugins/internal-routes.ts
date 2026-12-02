import {definePlugin} from "raiton/core"

/**
 * Plugin fonctionnel enregistré explicitement dans `main.ts`. Il ne porte pas
 * le suffixe `.plugin.ts`, donc le scanner ne le monte pas tout seul.
 *
 * `app.register(internalPlugin)` et `app.register(InternalPlugin)` produisent
 * le même résultat ; le nom stable évite un double montage.
 */
export const internalPlugin = definePlugin((scope) => {
    scope.get("/internal/ping", () => ({
        pong: true,
        scope: "internal",
        at: new Date().toISOString(),
    }))
}, "internal")

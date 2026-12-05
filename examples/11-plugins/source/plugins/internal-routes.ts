import {definePlugin} from "raiton/core"
import type {MiddlewareParametersInterface} from "raiton/types"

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

const INTERNAL_TOKEN = "internal-demo-token"

/**
 * Second plugin fonctionnel qui montre un middleware **bloquant**.
 *
 * `scope.use(...)` alimente le pipeline partagé par tout le scope (et donc par
 * l'application) : le middleware doit filtrer lui-même le chemin qu'il protège.
 * Sans `x-internal-token`, `/internal/secure` répond `401` sans appeler
 * `next()` ; toutes les autres routes continuent normalement.
 */
export const secureInternalPlugin = definePlugin((scope) => {
    scope.use(async ({context, next}: MiddlewareParametersInterface) => {
        const pathname = context.req.url.split("?")[0]

        if (!pathname.endsWith("/internal/secure")) {
            return next()
        }

        if (context.req.headers.get("x-internal-token") !== INTERNAL_TOKEN) {
            context.reply.status(401)
            return context.reply.send({
                statusCode: 401,
                error: true,
                message: "x-internal-token requis",
                errorCode: "UNAUTHORIZED",
            })
        }

        return next()
    })

    scope.get("/internal/secure", () => ({
        secure: true,
        scope: "internal-secure",
    }))
}, "internal-secure")

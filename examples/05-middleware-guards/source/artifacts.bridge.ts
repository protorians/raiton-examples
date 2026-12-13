import {defineArtifactBridge} from "raiton/core"
import {requestContext} from "./middleware/request-context.middleware.ts"

/**
 * Bridge local du projet.
 *
 * `requestContext` est un `MiddlewareCallable` sans décorateur : le scan par
 * suffixe classe `*.middleware.ts` mais ne l'ajoute pas au pipeline global.
 * Le descripteur `{middleware}` le monte une seule fois, à la place de
 * l'ancien `app.use(requestContext)` de `main.ts`.
 *
 * Les middlewares de route (`@Middleware(demoAuth)`) et les guards restent
 * déclarés sur les contrôleurs : le bridge ne monte que le pipeline global.
 */
export default defineArtifactBridge({
    artifacts: [
        {middleware: requestContext, name: "request-context"},
    ],
})

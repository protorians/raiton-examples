import type {Application} from "raiton/core"
import {requestContext} from "./request-context.middleware.ts"

/**
 * Composition root des middlewares globaux. Le même enregistrement est utilisé
 * par `main.ts` et par les tests d'intégration.
 */
export function registerGlobalMiddleware(app: Application): void {
    app.use(requestContext)
}

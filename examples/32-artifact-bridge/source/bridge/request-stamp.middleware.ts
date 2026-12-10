import type {MiddlewareCallable} from "raiton/types"

/**
 * Middleware global exposé par `{middleware: requestStamp}` dans le bridge.
 *
 * Le descripteur accepte une fonction ou un objet `{setup}`. Le middleware
 * s'exécute sur toutes les routes, y compris celles montées par le bridge et
 * par un package : il enveloppe donc aussi bien `ReportController` que
 * `I18nPlugin`.
 */
export const requestStamp: MiddlewareCallable = async ({context, next}) => {
    const requestId = crypto.randomUUID()
    context.state.bridgeRequestId = requestId

    try {
        await next()
    } finally {
        context.reply.header("x-artifact-bridge", "local")
        context.reply.header("x-artifact-bridge-request", requestId)
    }
}

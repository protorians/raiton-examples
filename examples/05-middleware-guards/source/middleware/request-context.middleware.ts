import type {MiddlewareCallable} from "raiton/types"

/**
 * Middleware global : mesure la requête, attribue un identifiant et expose le
 * tout dans `context.state` puis dans les en-têtes de réponse.
 */
export const requestContext: MiddlewareCallable = async ({context, next}) => {
    const startedAt = performance.now()
    const requestId = crypto.randomUUID()

    context.state.requestId = requestId
    context.state.requestStartedAt = startedAt

    await next()

    context.reply.header("x-request-id", requestId)
    context.reply.header("x-response-time", `${Math.round(performance.now() - startedAt)}ms`)
}

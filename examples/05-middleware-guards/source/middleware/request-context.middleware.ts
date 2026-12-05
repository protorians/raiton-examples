import type {MiddlewareCallable} from "raiton/types"

/**
 * Middleware global : mesure la requête, attribue un identifiant et expose le
 * tout dans `context.state` puis dans les en-têtes de réponse.
 *
 * L'identifiant n'est pas régénéré quand l'application en a déjà résolu un
 * (en-tête `x-request-id` fourni par le client ou identifiant généré par le
 * framework) : les logs et la réponse restent ainsi corrélés.
 *
 * Le `try/finally` garantit que les en-têtes sont écrits même lorsqu'un
 * middleware ou un guard rejette la requête.
 */
export const requestContext: MiddlewareCallable = async ({context, next}) => {
    const startedAt = performance.now()
    const requestId = String(context.state.requestId ?? crypto.randomUUID())

    context.state.requestStartedAt = startedAt

    try {
        await next()
    } finally {
        context.reply.header("x-request-id", requestId)
        context.reply.header("x-response-time", `${Math.round(performance.now() - startedAt)}ms`)
    }
}

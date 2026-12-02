import {HttpException, HttpStatus} from "raiton/framework"
import type {MiddlewareCallable} from "raiton/types"

export interface DemoUser {
    id: string
    role: "admin" | "member"
}

/**
 * Authentification de démonstration : le token est fictif et le rôle vient
 * d'un en-tête. En production, utilisez `@Authenticate` et une vraie stratégie.
 *
 * Le middleware lève une `HttpException` : la chaîne s'arrête et le handler de
 * route n'est pas exécuté.
 */
export const demoAuth: MiddlewareCallable = async ({context, next}) => {
    const authorization = context.req.headers.get("authorization")

    if (!authorization?.startsWith("Bearer ")) {
        throw new HttpException(
            "Authentification requise",
            HttpStatus.UNAUTHORIZED,
            "UNAUTHORIZED",
        )
    }

    const role = context.req.headers.get("x-user-role") === "admin" ? "admin" : "member"
    const user: DemoUser = {id: "user_demo", role}

    context.state.user = user
    ;(context.req as any).user = user
    await next()
}

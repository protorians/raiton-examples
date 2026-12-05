import {HttpException, HttpStatus} from "raiton/framework"
import type {MiddlewareCallable} from "raiton/types"

export interface DemoUser {
    id: string
    role: "admin" | "member"
}

/** Seul jeton accepté par cette authentification de démonstration. */
export const DEMO_TOKEN = "demo"

/**
 * Authentification de démonstration : le token est fictif et le rôle vient
 * d'un en-tête. En production, utilisez `@Authenticate` et une vraie stratégie.
 *
 * Trois refus distincts, tous en `401` mais avec des codes différents :
 * - en-tête absent ou d'un autre schéma : `UNAUTHORIZED` ;
 * - `Bearer` sans valeur : `UNAUTHORIZED` ;
 * - jeton inconnu : `INVALID_TOKEN`.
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

    const token = authorization.slice("Bearer ".length).trim()

    if (!token) {
        throw new HttpException(
            "Authentification requise",
            HttpStatus.UNAUTHORIZED,
            "UNAUTHORIZED",
        )
    }

    if (token !== DEMO_TOKEN) {
        throw new HttpException(
            "Jeton de démonstration invalide",
            HttpStatus.UNAUTHORIZED,
            "INVALID_TOKEN",
        )
    }

    // Any other value (including `Admin` or an unknown role) is downgraded to
    // `member`: the role header is a whitelist, never a passthrough.
    const role = context.req.headers.get("x-user-role") === "admin" ? "admin" : "member"
    const user: DemoUser = {id: "user_demo", role}

    context.state.user = user
    ;(context.req as any).user = user
    await next()
}

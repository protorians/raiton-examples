import {createHmac} from "node:crypto"
import {JWT_AUDIENCE, JWT_ISSUER, JWT_SECRET_ENV} from "./auth.constants.ts"

export interface DemoTokenOptions {
    sub?: string
    roles?: string[]
    scopes?: string[]
    ttlSec?: number
}

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url")
}

/**
 * Génère un JWT HS256 pour tester l'exemple en local. En production, les
 * tokens sont émis par votre fournisseur d'identité, pas par l'API.
 */
export function signDemoToken(options: DemoTokenOptions = {}): string {
    const secret = process.env[JWT_SECRET_ENV]

    if (!secret) {
        throw new Error(`La variable d'environnement ${JWT_SECRET_ENV} est requise.`)
    }

    const now = Math.floor(Date.now() / 1000)
    const header = encode({alg: "HS256", typ: "JWT"})
    const payload = encode({
        sub: options.sub ?? "user_demo",
        roles: options.roles ?? [],
        scopes: options.scopes ?? [],
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: now,
        exp: now + (options.ttlSec ?? 3600),
    })
    const signature = createHmac("sha256", secret)
        .update(`${header}.${payload}`)
        .digest("base64url")

    return `${header}.${payload}.${signature}`
}

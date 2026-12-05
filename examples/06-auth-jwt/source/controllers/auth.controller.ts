import {Authenticate, CurrentUser, Public, Roles, Scopes} from "raiton/auth"
import {Controllable, Get} from "raiton/framework"
import type {AuthPrincipal} from "raiton/types"

@Controllable("/auth")
@Authenticate("jwt")
export class AuthController {
    @Get("/me")
    me(@CurrentUser() user: AuthPrincipal) {
        return this.view(user)
    }

    @Get("/admin")
    @Roles("admin")
    admin(@CurrentUser() user: AuthPrincipal) {
        return {
            message: "Réservé aux administrateurs",
            user: this.view(user),
        }
    }

    @Get("/reports")
    @Scopes("reports:read")
    reports(@CurrentUser() user: AuthPrincipal) {
        return {
            message: "Rapports accessibles",
            user: this.view(user),
        }
    }

    /**
     * `GET /api/auth/audit`
     *
     * Roles and scopes accumulate: `@Roles` requires **all** listed roles (AND)
     * and `@Scopes` all listed scopes. `admin` alone is therefore rejected with
     * `403`, even with the right scope.
     */
    @Get("/audit")
    @Roles("admin", "auditor")
    @Scopes("reports:read")
    audit(@CurrentUser() user: AuthPrincipal) {
        return {
            message: "Journal d'audit accessible",
            user: this.view(user),
        }
    }

    /**
     * `GET /api/auth/claims`
     *
     * Curated view of the verified JWT claims. `attributes` holds the decoded
     * payload, so the handler can expose selected claims without ever leaking
     * the raw token or the signature.
     */
    @Get("/claims")
    claims(@CurrentUser() user: AuthPrincipal) {
        const claims = user.attributes ?? {}

        return {
            id: user.id,
            issuer: claims.iss ?? null,
            audience: claims.aud ?? null,
            issuedAt: claims.iat ?? null,
            expiresAt: claims.exp ?? null,
        }
    }

    @Get("/public")
    @Public()
    public() {
        return {message: "Cette route ne demande aucun token"}
    }

    @Get("/optional")
    @Authenticate({strategies: ["jwt"], optional: true})
    optional(@CurrentUser() user: AuthPrincipal | null) {
        return {
            authenticated: Boolean(user),
            user: user ? this.view(user) : null,
        }
    }

    private view(user: AuthPrincipal) {
        return {
            id: user.id,
            strategy: user.strategy,
            roles: user.roles ?? [],
            scopes: user.scopes ?? [],
        }
    }
}

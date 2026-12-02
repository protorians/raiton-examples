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

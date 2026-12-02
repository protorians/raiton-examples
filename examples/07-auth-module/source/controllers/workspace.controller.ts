import {
    AuthContext,
    Can,
    Tenant,
    TenantContext,
    type BusinessAuthContext,
} from "@raiton/auth"
import {Authenticate, CurrentUser} from "raiton/auth"
import {Controllable, Get} from "raiton/framework"
import type {AuthPrincipal} from "raiton/types"

/**
 * Contrôleur applicatif : il réutilise les gardes et les décorateurs du module.
 *
 * `@raiton/auth` ne remplace pas le routeur Raiton. L'application écrit ses
 * propres routes métier et compose les briques du module :
 * - `@Tenant()` vérifie l'appartenance et attache le contexte tenant ;
 * - `@Can()` applique une permission RBAC ;
 * - `@AuthContext()` / `@TenantContext()` injectent les vues vérifiées.
 */
@Controllable("/workspace")
@Authenticate("jwt")
export class WorkspaceController {
    @Get("/context")
    @Tenant()
    context(
        @CurrentUser() principal: AuthPrincipal | null,
        @AuthContext() auth: BusinessAuthContext | null,
        @TenantContext() tenant: any,
    ) {
        return {
            principal: {
                id: principal?.id ?? null,
                email: principal?.attributes?.email ?? null,
                roles: principal?.roles ?? [],
            },
            tenant,
            scope: auth?.scope ?? null,
            permissions: auth?.permissions ?? [],
        }
    }

    @Get("/members")
    @Tenant()
    @Can("member", "read")
    members(@AuthContext() auth: BusinessAuthContext | null) {
        return {
            organizationId: auth?.tenant?.id ?? null,
            allowed: true,
            note: "La permission member:read a été vérifiée par @Can().",
        }
    }

    @Get("/settings")
    @Tenant()
    @Can("setting", "update")
    settings(@CurrentUser() principal: AuthPrincipal | null) {
        return {
            userId: principal?.id ?? null,
            allowed: true,
            note: "La permission setting:update a été vérifiée par @Can().",
        }
    }
}

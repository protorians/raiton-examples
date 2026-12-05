import {
    AuthContext,
    AuthRuntime,
    Can,
    isAuthError,
    Tenant,
    TenantContext,
    type BusinessAuthContext,
} from "@raiton/auth"
import {Authenticate, CurrentUser} from "raiton/auth"
import {
    Body,
    Controllable,
    Delete,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Post,
} from "raiton/framework"
import type {AuthPrincipal} from "raiton/types"

interface InviteBody {
    target?: string
    roleId?: string
}

/**
 * Application controller that reuses the module guards and decorators.
 *
 * `@raiton/auth` does not replace the Raiton router. The application keeps its
 * own business routes and composes the module building blocks:
 * - `@Tenant()` verifies membership and attaches the tenant context;
 * - `@Can()` applies a RBAC permission;
 * - `@AuthContext()` / `@TenantContext()` inject the verified views.
 *
 * The added routes below cover the less obvious paths: a 404 on a member that
 * does not exist, an idempotent invitation creation and a non-throwing way to
 * introspect the effective permissions of the caller.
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

    /**
     * `GET /api/workspace/members/:memberId`
     *
     * Reads a single member after the same `member:read` guard. The guard runs
     * before the handler, so an unknown member is a `404` for an authorized
     * caller and never leaks whether the member exists to an unauthorized one.
     */
    @Get("/members/:memberId")
    @Tenant()
    @Can("member", "read")
    async member(
        @AuthContext() auth: BusinessAuthContext | null,
        @Param("memberId") memberId: string,
    ) {
        const tenantId = auth?.tenant?.id
        if (!tenantId) {
            throw new HttpException("Organisation requise", HttpStatus.UNAUTHORIZED, "AUTH_TENANT_REQUIRED")
        }

        const members = await AuthRuntime.require().organizations.listMembers(tenantId)
        const member = members.items.find((item) => item.userId === memberId)
        if (!member) {
            throw new HttpException(
                `Membre introuvable : ${memberId}`,
                HttpStatus.NOT_FOUND,
                "MEMBER_NOT_FOUND",
            )
        }

        return member
    }

    /**
     * `DELETE /api/workspace/members/:memberId`
     *
     * Removing a member is a second, distinct RBAC surface (`member:delete`).
     * An unknown or already removed member is a `404` decided by the
     * application, but the invariants that protect the tenant stay in the
     * module: a founder cannot be removed and the last administrator cannot be
     * dropped either. Those `AuthError` values are re-thrown as
     * `HttpException` so the response keeps the module `code` and status while
     * using the example error envelope.
     */
    @Delete("/members/:memberId")
    @Tenant()
    @Can("member", "delete")
    async removeMember(
        @AuthContext() auth: BusinessAuthContext | null,
        @Param("memberId") memberId: string,
    ) {
        const tenantId = auth?.tenant?.id
        const actorId = auth?.user?.id
        if (!tenantId || !actorId) {
            throw new HttpException("Organisation requise", HttpStatus.UNAUTHORIZED, "AUTH_TENANT_REQUIRED")
        }

        // `listMembers` keeps removed memberships around with `status:
        // "removed"`, so the check only accepts active ones: the second delete
        // is a stable `404` instead of a module `403`.
        const members = await AuthRuntime.require().organizations.listMembers(tenantId)
        const active = members.items.some((item) => item.userId === memberId && item.status === "active")
        if (!active) {
            throw new HttpException(
                `Membre introuvable : ${memberId}`,
                HttpStatus.NOT_FOUND,
                "MEMBER_NOT_FOUND",
            )
        }

        try {
            await AuthRuntime.require().organizations.removeMember(actorId, tenantId, memberId)
        } catch (error) {
            if (isAuthError(error)) {
                throw new HttpException(error.message, error.status, error.code)
            }
            throw error
        }

        return {removed: true, memberId}
    }

    /**
     * `POST /api/workspace/invitations`
     *
     * The module invitation flow is idempotent while a pending invitation
     * exists: a second call rotates the token and keeps the same invitation id
     * instead of creating a duplicate. The plain token is never returned here;
     * the notification fallback (`sync`) is responsible for delivery.
     */
    @Post("/invitations")
    @Tenant()
    @Can("invitation", "create")
    async invite(
        @AuthContext() auth: BusinessAuthContext | null,
        @Body() body: InviteBody = {},
    ) {
        const tenantId = auth?.tenant?.id
        const actorId = auth?.user?.id
        if (!tenantId || !actorId) {
            throw new HttpException("Organisation requise", HttpStatus.UNAUTHORIZED, "AUTH_TENANT_REQUIRED")
        }

        const target = readText(body.target)
        if (!target) {
            throw new HttpException("target est requis", HttpStatus.BAD_REQUEST, "VALIDATION_ERROR")
        }

        const result = await AuthRuntime.require().organizations.invite(
            actorId,
            tenantId,
            target,
            body.roleId,
        )

        return {
            statusCode: HttpStatus.CREATED,
            data: {
                invitationId: result.invitation.id,
                expiresAt: result.invitation.expiresAt,
            },
        }
    }

    /**
     * `GET /api/workspace/permissions/:domain/:action`
     *
     * `@Can()` denies with a `403`. When the UI only needs to hide a button,
     * returning a boolean avoids turning an expected negative into an error.
     */
    @Get("/permissions/:domain/:action")
    @Tenant()
    permissions(
        @AuthContext() auth: BusinessAuthContext | null,
        @Param("domain") domain: string,
        @Param("action") action: string,
    ) {
        const permission = `${domain}:${action}`
        return {
            permission,
            allowed: (auth?.permissions ?? []).includes(permission),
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

function readText(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

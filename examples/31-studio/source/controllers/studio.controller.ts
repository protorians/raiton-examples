import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Post,
    Query,
} from "raiton/framework"
import {
    CAPABILITY_DEFINITIONS,
    normalizeCapability,
    StudioRuntime,
    STUDIO_EVENTS,
} from "@raiton/studio"
import type {StudioCapabilityId, StudioEventContext} from "@raiton/studio"
import {studioAuditLog} from "../studio/studio-audit.service.ts"

interface StudioActionBody {
    action?: string
    resource?: string
    capability?: string
    actorId?: string
    tenantId?: string
    correlationId?: string
}

const MAX_ACTION_LENGTH = 120

function text(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed ? trimmed : null
}

/**
 * Host-facing Studio console.
 *
 * Studio itself mounts under `studio.basePath` and serves its SPA and its own
 * `/api/health` route. This controller exposes the same kernel through the
 * application API so the example can be inspected with plain HTTP:
 *
 * - health and resolved capabilities;
 * - safe configuration summary (no token, no secret);
 * - capability-gated actions that emit `StudioAction` and write an audit proof.
 *
 * A disabled capability is refused before anything is emitted, which mirrors
 * Studio's fail-closed contract.
 */
@Controllable("/studio")
export class StudioController {
    @Get("/health")
    async health() {
        const kernel = StudioRuntime.require()
        const report = await kernel.health()

        return {
            ...report,
            links: {
                ui: kernel.config.basePath,
                health: `${kernel.config.basePath}/api/health`,
            },
        }
    }

    @Get("/capabilities")
    capabilities() {
        const kernel = StudioRuntime.require()

        return {
            enabled: kernel.capabilities,
            capabilities: CAPABILITY_DEFINITIONS.map((definition) => ({
                id: definition.id,
                label: definition.label,
                requires: definition.requires,
                implemented: definition.implemented,
                enabled: kernel.capability(definition.id),
            })),
        }
    }

    @Get("/config")
    async config() {
        const kernel = StudioRuntime.require()
        const health = await kernel.health()

        return {
            enabled: kernel.config.enabled,
            basePath: kernel.config.basePath,
            auth: kernel.config.auth,
            capabilities: kernel.capabilities,
            database: kernel.config.database,
            ui: kernel.config.ui,
            debug: kernel.config.debug,
            assets: {
                directory: kernel.config.assets.directory,
                available: health.assets.available,
            },
        }
    }

    @Get("/actions")
    actions(@Query("tenantId") tenantId?: string) {
        return {actions: studioAuditLog.list(text(tenantId))}
    }

    @Post("/actions")
    async perform(@Body() body: StudioActionBody) {
        const kernel = StudioRuntime.require()
        const action = text(body?.action)

        if (!action) {
            throw new HttpException(
                "action must be a non-empty string",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "STUDIO_ACTION_INVALID",
            )
        }

        if (action.length > MAX_ACTION_LENGTH) {
            throw new HttpException(
                `action must be at most ${MAX_ACTION_LENGTH} characters`,
                HttpStatus.UNPROCESSABLE_ENTITY,
                "STUDIO_ACTION_INVALID",
            )
        }

        let capability: StudioCapabilityId = "crud"
        if (body?.capability !== undefined) {
            try {
                capability = normalizeCapability(body.capability)
            } catch {
                throw new HttpException(
                    `Unknown Studio capability: ${String(body.capability)}`,
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "STUDIO_CAPABILITY_UNKNOWN",
                )
            }
        }

        if (!kernel.capability(capability)) {
            throw new HttpException(
                `Studio capability "${capability}" is disabled`,
                HttpStatus.FORBIDDEN,
                "STUDIO_CAPABILITY_DISABLED",
            )
        }

        const audit = studioAuditLog.record({
            action,
            resource: text(body?.resource),
            capability,
            actorId: text(body?.actorId),
            tenantId: text(body?.tenantId),
            correlationId: text(body?.correlationId),
        })

        const context: StudioEventContext = {
            tenantId: audit.tenantId ?? undefined,
            actorId: audit.actorId ?? undefined,
            correlationId: audit.correlationId,
        }

        await kernel.emit(STUDIO_EVENTS.ACTION, {
            action: audit.action,
            resource: audit.resource,
            capability: audit.capability,
            decision: audit.decision,
            auditId: audit.id,
        }, context)

        return {
            decision: audit.decision,
            capability: audit.capability,
            audit,
        }
    }
}

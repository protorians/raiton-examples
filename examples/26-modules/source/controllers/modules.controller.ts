import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    ModuleError,
    ModuleManager,
    Param,
    Post,
} from "raiton/framework"
import type {ModuleState} from "raiton/types"
import type {MemoryNotificationsAdapter} from "../modules/notifications.module.ts"

interface SendNotificationBody {
    channel?: "email" | "sms"
    to?: string
    message?: string
}

interface RecordAuditBody {
    action?: string
}

/**
 * Observation controller: it reads the current module manager.
 *
 * In development, `RaitonThread` calls `installFromProject()` after artifacts
 * are mounted. Tests install modules explicitly, which keeps the routes
 * deterministic.
 */
@Controllable("/modules")
export class ModulesController {
    @Get("/")
    list() {
        return {
            modules: ModuleManager.current.list().map((state) => ({
                name: state.name,
                status: state.status,
                capabilities: state.capabilities,
                version: state.definition.version,
                installedAt: state.installedAt,
                error: state.error,
            })),
        }
    }

    @Get("/health")
    async health() {
        return {modules: await ModuleManager.current.health()}
    }

    /**
     * `GET /api/modules/:name/capabilities`
     *
     * Distinguishes the *declared* capabilities (with their prerequisites)
     * from the *enabled* set resolved at install time. This is the readable
     * counterpart of `MODULE_CAPABILITY_MISSING`: comparing both lists tells
     * you whether a capability is off by default or was explicitly disabled.
     */
    @Get("/:name/capabilities")
    capabilities(@Param("name") name: string) {
        const state = this.require(name)

        return {
            name: state.name,
            enabled: state.capabilities,
            declared: (state.definition.capabilities ?? []).map((capability) => ({
                name: capability.name,
                requires: capability.requires ?? [],
                default: capability.default ?? false,
                optional: capability.optional ?? false,
                enabled: state.capabilities.includes(capability.name),
            })),
        }
    }

    /**
     * `POST /api/modules/notifications/send`
     *
     * Calls the service the module registered (`notifications:service`), not a
     * controller-owned copy: the example proves that module state, capability
     * gates and adapter data stay consistent across the HTTP surface.
     *
     * - `channel` must be `email` or `sms`;
     * - a channel whose capability is disabled is refused with
     *   `409 MODULE_CAPABILITY_MISSING` (the service exists, the feature is off);
     * - a stopped module loses its services, so the call fails early with
     *   `409 MODULE_NOT_INSTALLED`.
     */
    @Post("/notifications/send")
    async sendNotification(@Body() body: SendNotificationBody) {
        const state = this.requireInstalled("notifications")

        const channel = body?.channel
        if (channel !== "email" && channel !== "sms") {
            throw new HttpException(
                "channel must be \"email\" or \"sms\"",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_NOTIFICATION",
            )
        }

        if (!state.capabilities.includes(channel)) {
            throw new HttpException(
                `Capability "${channel}" is disabled on module "notifications"`,
                HttpStatus.CONFLICT,
                "MODULE_CAPABILITY_MISSING",
            )
        }

        const to = typeof body?.to === "string" ? body.to.trim() : ""
        const message = typeof body?.message === "string" ? body.message.trim() : ""
        if (!to || !message) {
            throw new HttpException(
                "to and message must be non-empty strings",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_NOTIFICATION",
            )
        }

        const adapter = ModuleManager.current.locator
            .get<MemoryNotificationsAdapter>("notifications:adapter")
        if (!adapter) {
            throw new HttpException(
                "Module \"notifications\" exposes no memory adapter",
                HttpStatus.CONFLICT,
                "MODULE_SERVICE_MISSING",
            )
        }

        return {
            notification: adapter.send(channel, to, message),
            sent: adapter.sent.length,
        }
    }

    /**
     * `POST /api/modules/audit/record`
     *
     * Appends an entry through the `audit:service` token registered by the
     * class module `setup()`. Reading `trail` back proves the singleton is the
     * same instance the module health check reports on.
     */
    @Post("/audit/record")
    async recordAudit(@Body() body: RecordAuditBody) {
        this.requireInstalled("audit")

        const action = typeof body?.action === "string" ? body.action.trim() : ""
        if (!action) {
            throw new HttpException(
                "action must be a non-empty string",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_AUDIT_ENTRY",
            )
        }

        const service = ModuleManager.current.locator
            .get<{record(action: string): void; trail: string[]}>("audit:service")
        if (!service) {
            throw new HttpException(
                "Module \"audit\" exposes no audit:service",
                HttpStatus.CONFLICT,
                "MODULE_SERVICE_MISSING",
            )
        }

        service.record(action)

        return {recorded: action, entries: service.trail.length}
    }

    /**
     * `POST /api/modules/:name/stop`
     *
     * Runs `teardown()` and the adapter `close()` hook. Stopping is not
     * idempotent in Raiton: a second call throws `MODULE_NOT_INSTALLED`, which
     * is mapped to `409 Conflict` so callers can tell "already stopped" from
     * "never existed" (`404`).
     */
    @Post("/:name/stop")
    async stop(@Param("name") name: string) {
        const state = this.require(name)

        try {
            await ModuleManager.current.stop(name)
        } catch (error) {
            if (error instanceof ModuleError) {
                throw new HttpException(error.message, HttpStatus.CONFLICT, error.code)
            }
            throw error
        }

        return {
            name,
            status: ModuleManager.current.get(name)?.status ?? state.status,
        }
    }

    @Get("/:name")
    inspect(@Param("name") name: string) {
        const state = this.require(name)

        return {
            name: state.name,
            status: state.status,
            capabilities: state.capabilities,
            adapter: state.adapter?.name,
            config: state.config,
            provides: state.definition.provides ?? [],
            requires: state.definition.requires ?? [],
            stoppedAt: state.stoppedAt,
            error: state.error,
        }
    }

    /** Shared 404 path so every route reports the same stable error code. */
    private require(name: string) {
        const state = ModuleManager.current.get(name)
        if (!state) {
            throw new HttpException(
                `Module inconnu : ${name}`,
                HttpStatus.NOT_FOUND,
                "MODULE_NOT_FOUND",
            )
        }
        return state
    }

    /**
     * Service routes need a live module: a stopped module keeps its state but
     * loses its locator entries, so `409` is more accurate than `404`.
     */
    private requireInstalled(name: string): ModuleState {
        const state = this.require(name)
        if (state.status !== "installed") {
            throw new HttpException(
                `Module "${name}" is ${state.status}`,
                HttpStatus.CONFLICT,
                "MODULE_NOT_INSTALLED",
            )
        }
        return state
    }
}

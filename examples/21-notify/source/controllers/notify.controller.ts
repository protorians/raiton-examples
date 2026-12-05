import {Body, Controllable, Get, HttpException, HttpStatus, Param, Post, Query} from "raiton/framework"
import {NotifyRuntime, type NotifyError} from "@raiton/notify"
import {ensureTemplate} from "../notify/templates.ts"

interface WelcomeBody {
    email?: string
    name?: string
    userId?: string
    channels?: string[]
}

interface PreviewBody {
    template?: string
    name?: string
}

interface PreferenceBody {
    userId?: string
    channel?: string
    category?: string
    enabled?: boolean
}

interface InboxReadBody {
    userId?: string
}

const CHANNELS = ["email", "sms", "push", "in-app"]

function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as NotifyError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

@Controllable("/notify")
export class NotifyController {
    /**
     * Sends the welcome template on the requested channels. Unknown channels
     * are rejected up front: silently dropping them would report "sent" while
     * the recipient never received anything.
     */
    @Post("/welcome")
    async welcome(@Body() body: WelcomeBody) {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        if (body.channels?.some(channel => !CHANNELS.includes(channel))) {
            throw new HttpException(
                "Canal de notification inconnu.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "NOTIFY_CHANNEL_UNKNOWN",
            )
        }

        const name = body.name?.trim() || "Ada"
        try {
            const result = await kernel.notifications.send({
                userId: body.userId?.trim() || "user-1",
                recipient: body.email?.trim() || "ada@example.com",
                category: "transactional",
                template: "welcome",
                channels: (body.channels as any) ?? ["email", "in-app"],
                data: {name},
            })

            return {
                status: result.status,
                template: result.rendered?.template ?? null,
                rendered: result.rendered?.body ?? null,
                reason: result.reason ?? null,
                deliveries: result.deliveries.map(delivery => ({
                    channel: delivery.channel,
                    status: delivery.status,
                    reason: delivery.error ?? null,
                })),
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Read-only rendering used by editors and support tools. `preview()` never
     * sends anything and keeps unresolved variables visible in `missing`
     * instead of throwing, which is the opposite of `send()`.
     */
    @Post("/preview")
    async preview(@Body() body: PreviewBody) {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        try {
            const rendered = await kernel.templates.preview(body.template?.trim() || "welcome", {
                variables: body.name === undefined ? {} : {name: body.name.trim()},
            })

            return {
                template: rendered.template,
                version: rendered.version,
                locale: rendered.locale,
                subject: rendered.subject ?? null,
                body: rendered.body,
                missing: rendered.missing,
                deprecated: rendered.deprecated,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/templates")
    async templates() {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        const templates = await kernel.templates.list()
        return {
            count: templates.length,
            templates: await Promise.all(templates.map(async template => {
                const versions = await kernel.templates.listVersions(template.id)
                return {
                    name: template.name,
                    category: template.category,
                    channels: template.channels,
                    variables: template.variables,
                    currentVersion: template.currentVersion,
                    versions: versions.map(version => ({
                        version: version.version,
                        status: version.status,
                        locale: version.locale ?? null,
                    })),
                }
            })),
        }
    }

    /**
     * Records a channel preference. Disabled channels are still recorded as
     * `skipped` deliveries on the next send, so the audit trail explains why a
     * recipient did not receive a message.
     */
    @Post("/preferences")
    async preference(@Body() body: PreferenceBody) {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        try {
            const preference = await kernel.preferences.set({
                userId: body.userId?.trim() || "user-1",
                channel: (body.channel?.trim() || "in-app") as any,
                category: body.category?.trim() || "transactional",
                enabled: body.enabled ?? false,
            })

            return {
                id: preference.id,
                userId: preference.userId,
                channel: preference.channel,
                category: preference.category,
                enabled: preference.enabled,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/inbox")
    async inbox(@Query("userId") userId?: string) {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        const result = await kernel.inbox.list({
            userId: userId?.trim() || "user-1",
        })

        return {
            unread: result.unread,
            count: result.items.length,
            items: result.items.map(item => ({
                id: item.notification.id,
                category: item.notification.category,
                template: item.notification.templateName ?? null,
                status: item.notification.status,
                read: Boolean(item.notification.readAt),
                deliveries: item.deliveries.map(delivery => ({
                    channel: delivery.channel,
                    status: delivery.status,
                })),
            })),
        }
    }

    /**
     * Marks one in-app notification as read. The read timestamp is written once
     * and never overwritten, so replaying the request is idempotent. Ownership
     * is checked by the module: another user receives 403, an unknown id 404.
     */
    @Post("/inbox/:id/read")
    async markRead(@Param("id") id: string, @Body() body: InboxReadBody) {
        const kernel = NotifyRuntime.require()
        await ensureTemplate(kernel)

        try {
            const notification = await kernel.inbox.markRead({
                notificationId: id,
                userId: body?.userId?.trim() || "user-1",
            })

            return {
                id: notification.id,
                read: Boolean(notification.readAt),
                readAt: notification.readAt ?? null,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/health")
    async health() {
        return NotifyRuntime.require().health()
    }
}

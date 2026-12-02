import {EventSubscriber, Inject, OnEvent} from "raiton/framework"
import type {EventContextInterface} from "raiton/types"
import {
    UserRegistered,
    WelcomeEmailQueued,
    type UserRegisteredPayload,
    type WelcomeEmailQueuedPayload,
} from "../events/user-registered.event.ts"
import {UserProjection} from "../users/user.projection.ts"

/**
 * Un subscriber est un singleton DI découvert par le scanner (`*.subscriber.ts`).
 *
 * - `idempotency: true` : un même événement rejoué n'est traité qu'une fois.
 * - `retry` : la politique est héritée de `events.retry` dans la configuration.
 * - `dlq: true` : après épuisement, l'enveloppe est conservée pour investigation.
 */
@EventSubscriber({
    name: "user-events",
    transport: "memory",
    queue: "user-events",
    concurrency: 1,
    retry: {attempts: 2, backoff: "fixed", baseDelayMs: 10, jitter: false},
    dlq: true,
    idempotency: true,
})
export class UserEventsSubscriber {
    constructor(@Inject(UserProjection) private readonly projection: UserProjection) {
    }

    @OnEvent(UserRegistered)
    async registered(ctx: EventContextInterface<UserRegisteredPayload>): Promise<void> {
        this.projection.appendTimeline(ctx.payload.userId, {
            event: ctx.name,
            eventId: ctx.id,
            correlationId: ctx.envelope.correlationId,
            causationId: ctx.envelope.causationId,
            at: new Date().toISOString(),
        })

        // `ctx.publish` conserve la corrélation et renseigne la causalité.
        await ctx.publish(WelcomeEmailQueued, {
            userId: ctx.payload.userId,
            email: ctx.payload.email,
        })
    }

    @OnEvent(WelcomeEmailQueued)
    queued(ctx: EventContextInterface<WelcomeEmailQueuedPayload>): void {
        this.projection.markWelcomeEmailQueued(ctx.payload.userId)
        this.projection.appendTimeline(ctx.payload.userId, {
            event: ctx.name,
            eventId: ctx.id,
            correlationId: ctx.envelope.correlationId,
            causationId: ctx.envelope.causationId,
            at: new Date().toISOString(),
        })
    }
}

import {LifetimeEnum} from "@protorians/core"
import {Inject, Injectable} from "raiton/framework"
import {EventBus} from "raiton/core"
import type {PublishReceiptInterface} from "raiton/types"
import {
    UserRegistered,
    WelcomeEmailQueued,
    type UserRegisteredPayload,
} from "../events/user-registered.event.ts"
import {UserProjection} from "./user.projection.ts"
import type {UserView} from "./user.types.ts"

export interface RegisteredUserResult {
    user: UserView
    event: PublishReceiptInterface
}

/**
 * Le service ne dépend pas du transport : il publie un contrat sur `EventBus`.
 * En développement, le transport mémoire livre au subscriber du même
 * processus ; en production, la même ligne viserait Redis Streams ou RabbitMQ.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class UsersService {
    constructor(
        @Inject(EventBus) private readonly events: EventBus,
        @Inject(UserProjection) private readonly projection: UserProjection,
    ) {
    }

    async register(payload: UserRegisteredPayload, correlationId?: string): Promise<RegisteredUserResult> {
        const user = this.projection.register(payload)

        const event = await this.events.publish(UserRegistered, payload, {
            ...(correlationId ? {correlationId} : {}),
            headers: {"x-example-source": "http"},
        })

        return {user, event}
    }

    /**
     * Replay the derived welcome-email event with a deterministic id.
     *
     * The subscriber has `idempotency: true`, so calling this twice for the
     * same user publishes two envelopes but only the first one mutates the
     * projection. That is the difference between at-least-once delivery and
     * duplicated side effects.
     */
    async requestWelcomeEmail(userId: string, correlationId?: string): Promise<RegisteredUserResult | null> {
        const user = this.projection.find(userId)
        if (!user) return null

        const event = await this.events.publish(WelcomeEmailQueued, {
            userId: user.id,
            email: user.email,
        }, {
            id: `welcome:${user.id}`,
            ...(correlationId ? {correlationId} : {}),
            headers: {"x-example-source": "http-replay"},
        })

        return {user, event}
    }

    list(): UserView[] {
        return this.projection.all()
    }

    find(id: string): UserView | undefined {
        return this.projection.find(id)
    }

    /**
     * Duplicate guard for the HTTP entry point. It is deliberately kept out of
     * `register`: replaying an event (a legitimate at-least-once delivery) must
     * stay possible, while creating a second identity for the same inbox is a
     * client error.
     */
    findByEmail(email: string): UserView | undefined {
        return this.projection.findByEmail(email)
    }
}

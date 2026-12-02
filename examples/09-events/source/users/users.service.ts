import {LifetimeEnum} from "@protorians/core"
import {Inject, Injectable} from "raiton/framework"
import {EventBus} from "raiton/core"
import type {PublishReceiptInterface} from "raiton/types"
import {UserRegistered, type UserRegisteredPayload} from "../events/user-registered.event.ts"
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

    list(): UserView[] {
        return this.projection.all()
    }

    find(id: string): UserView | undefined {
        return this.projection.find(id)
    }
}

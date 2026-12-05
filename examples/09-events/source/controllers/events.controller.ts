import {Controllable, Get, HttpException, HttpStatus, Param} from "raiton/framework"
import type {EventDefinition} from "raiton/types"
import {UserRegistered, WelcomeEmailQueued} from "../events/user-registered.event.ts"

/**
 * The contracts declared by this example, in publication order. Keeping the
 * list in one place makes the catalogue deterministic and easy to assert.
 */
const CONTRACTS: EventDefinition<any>[] = [UserRegistered, WelcomeEmailQueued]

/**
 * Read-only catalogue of the event contracts.
 *
 * `defineEvent` already carries everything a consumer needs: the stable
 * `name@version` identity, the JSON Schema derived from the payload schema and
 * the declared examples. The routes expose that metadata so a client (or an
 * AsyncAPI generator) does not have to import the TypeScript module.
 */
@Controllable("/events")
export class EventsController {
    @Get("/contracts")
    contracts() {
        return {contracts: CONTRACTS.map(describe)}
    }

    /**
     * `GET /api/events/contracts/:name`
     *
     * The lookup uses the event name (`examples.user.registered`), not the
     * `name@version` key: the version is part of the returned payload.
     */
    @Get("/contracts/:name")
    contract(@Param("name") name: string) {
        const contract = CONTRACTS.find((entry) => entry.name === name)
        if (!contract) {
            throw new HttpException(
                `Contrat inconnu : ${name}`,
                HttpStatus.NOT_FOUND,
                "EVENT_CONTRACT_NOT_FOUND",
            )
        }

        return describe(contract)
    }
}

function describe(contract: EventDefinition<any>) {
    return {
        name: contract.name,
        version: contract.version,
        key: `${contract.name}@${contract.version}`,
        description: contract.description ?? null,
        payload: contract.jsonSchema(),
        examples: (contract.examples ?? []).map((example) => ({
            name: example.name,
            payload: example.payload,
        })),
    }
}

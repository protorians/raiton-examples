import {CommandBus} from "raiton/core"
import {idempotencyMiddleware, MemoryIdempotencyStore} from "raiton/cqrs"

const store = new MemoryIdempotencyStore()
let configured = false

/**
 * Installe l'idempotence sur le bus de commandes global.
 *
 * Les middlewares par défaut (logging, metrics, autorisation) sont montés par
 * `Application` quand `cqrs.enabled` est vrai. L'idempotence est opt-in et
 * nécessite un store applicatif : c'est ce que fait cette fonction.
 */
export function configureCqrsExample(): void {
    if (configured) return
    CommandBus.current.pipeline.use(idempotencyMiddleware(store, 60_000))
    configured = true
}

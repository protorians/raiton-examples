import {LifetimeEnum} from "@protorians/core"
import {
    Agent,
    AgentGuardrail,
    AgentTool,
    Inject,
} from "raiton/framework"
import type {AgentGuardrailContext} from "raiton/types"
import {OrdersService} from "../orders/orders.service.ts"

/**
 * Longueur maximale d'un message accepté par l'agent.
 *
 * 280 est une frontière de démonstration, pas une limite de modèle : elle rend
 * le guardrail `input-budget` reproductible et vérifiable au caractère près.
 */
export const SUPPORT_MAX_INPUT_LENGTH = 280

/**
 * Agent de classe : `@Agent()` l'enregistre dans le registre global, expose
 * l'outil `lookup-order`, bloque les demandes contenant « secret » puis, dans
 * cet ordre, celles qui dépassent {@link SUPPORT_MAX_INPUT_LENGTH} caractères.
 *
 * L'ordre de déclaration des méthodes est l'ordre d'évaluation : le premier
 * guardrail qui refuse interrompt le run. Un message long *et* contenant un
 * secret est donc attribué à `no-secrets`.
 */
@Agent({
    name: "support",
    description: "Assistant de suivi de commande",
    instructions: "Utilise l'outil lookup-order quand l'utilisateur parle d'une commande.",
    model: "demo-1",
    provider: "demo",
    maxSteps: 4,
})
export class SupportAgent {
    constructor(@Inject(OrdersService) private readonly orders: OrdersService) {
    }

    @AgentTool({
        name: "lookup-order",
        description: "Retourne le statut et le transporteur d'une commande",
    })
    lookupOrder(input: {id: string}) {
        return this.orders.find(input.id)
    }

    @AgentGuardrail({name: "no-secrets"})
    noSecrets(context: AgentGuardrailContext) {
        if (context.input && /secret|mot de passe/i.test(context.input)) {
            return {
                allowed: false,
                reason: "Les secrets ne doivent jamais être envoyés au modèle.",
            }
        }
        return {allowed: true}
    }

    @AgentGuardrail({name: "input-budget"})
    inputBudget(context: AgentGuardrailContext) {
        // Les phases `before-tool` et `after-response` ne portent pas de
        // `input` : seul `before-run` mesure le message utilisateur.
        if (context.phase !== "before-run" || typeof context.input !== "string") {
            return {allowed: true}
        }
        if (context.input.length > SUPPORT_MAX_INPUT_LENGTH) {
            return {
                allowed: false,
                reason: `Le message dépasse ${SUPPORT_MAX_INPUT_LENGTH} caractères.`,
            }
        }
        return {allowed: true}
    }
}

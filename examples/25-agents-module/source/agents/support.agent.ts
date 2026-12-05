import {Agent, Tool} from "@raiton/agents"

/**
 * Un agent est un artefact versionné : la classe déclare son identité et ses
 * tools. `harvestAgentModule` produit la définition exécutable au démarrage.
 *
 * `approval.requiredFor` place `refund_order` derrière une décision humaine :
 * le run s'arrête en `awaiting_approval` et reprend après `kernel.approve()`.
 * `maxSteps` compte les tours de modèle, pas les lignes de trace.
 */
@Agent({
    name: "support",
    description: "Répond aux demandes de support",
    instructions: "Consulte la commande avant de confirmer quoi que ce soit.",
    tools: ["lookup_order", "refund_order"],
    budget: {maxSteps: 4, maxToolCalls: 2, maxTokens: 4_000},
    approval: {requiredFor: ["refund_order"]},
})
export class SupportAgent {
    @Tool({
        description: "Retrouve une commande par son identifiant",
        inputSchema: {
            type: "object",
            properties: {orderId: {type: "string"}},
            required: ["orderId"],
            additionalProperties: false,
        },
    })
    async lookup_order(input: {orderId: string}) {
        return {orderId: input.orderId, status: "shipped", carrier: "Raiton Express"}
    }

    /**
     * Tool sensible : aucune exécution sans approbation explicite. Le schéma
     * d'entrée est validé avant l'exécution ; un argument manquant produit
     * `TOOL_INPUT_INVALID` et termine le run en `failed`.
     */
    @Tool({
        description: "Rembourse une commande après approbation",
        inputSchema: {
            type: "object",
            properties: {orderId: {type: "string"}, amount: {type: "number"}},
            required: ["orderId", "amount"],
            additionalProperties: false,
        },
    })
    async refund_order(input: {orderId: string; amount: number}) {
        return {orderId: input.orderId, refunded: input.amount, currency: "EUR"}
    }
}

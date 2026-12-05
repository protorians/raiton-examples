import {defineProvider} from "raiton/framework"
import type {AiChatRequest, AiChatResponse, AiProvider, AiUsage} from "raiton/types"

function usage(prompt: number, completion: number): AiUsage {
    return {
        promptTokens: prompt,
        completionTokens: completion,
        totalTokens: prompt + completion,
        cost: 0,
        currency: "EUR",
    }
}

function lastUserMessage(request: AiChatRequest): string {
    return [...request.messages].reverse().find((message) => message.role === "user")?.content ?? ""
}

/**
 * Extract the order identifier from the user prompt.
 *
 * The demo provider is deliberately naive but it must not always answer for
 * `order_42`: otherwise an unknown identifier would silently look like a
 * successful lookup. Falling back to `order_42` keeps the documented happy
 * path working for prompts that mention an order without an identifier.
 */
function orderIdFromPrompt(prompt: string): string {
    return prompt.match(/order_[a-z0-9]+/i)?.[0].toLowerCase() ?? "order_42"
}

/**
 * Provider déterministe : aucun réseau, aucune clé, aucun coût.
 *
 * Le premier appel demande l'outil `lookup-order`. Quand le runtime renvoie le
 * résultat sous forme de message `tool`, le second appel produit la réponse
 * finale. C'est suffisant pour tester un agent complet hors ligne.
 */
export const demoProvider: AiProvider = defineProvider({
    name: "demo",

    async chat(request: AiChatRequest): Promise<AiChatResponse> {
        const prompt = lastUserMessage(request)

        if (!/commande|order/i.test(prompt)) {
            return {
                model: request.model ?? "demo-1",
                message: {
                    role: "assistant",
                    content: "Je peux consulter une commande si vous me donnez son identifiant.",
                },
                finishReason: "stop",
                usage: usage(12, 18),
            }
        }

        const toolMessage = [...request.messages].reverse().find((message) => message.role === "tool")
        if (!toolMessage) {
            return {
                model: request.model ?? "demo-1",
                message: {role: "assistant", content: ""},
                toolCalls: [{
                    id: "call_order_1",
                    name: "lookup-order",
                    arguments: {id: orderIdFromPrompt(prompt)},
                }],
                finishReason: "tool-calls",
                usage: usage(20, 8),
            }
        }

        const order = JSON.parse(toolMessage.content) as {id: string; status: string; carrier?: string}

        return {
            model: request.model ?? "demo-1",
            message: {
                role: "assistant",
                content: `La commande ${order.id} est ${order.status}` +
                    (order.carrier ? ` (transporteur : ${order.carrier})` : "") + ".",
            },
            finishReason: "stop",
            usage: usage(28, 16),
        }
    },
})

import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Post,
    Query,
} from "raiton/framework"
import {AiRuntime, isAiError} from "@raiton/ai"

interface ChatBody {
    prompt?: string
    model?: string
}

const DEFAULT_PROMPT = "Résume Raiton en une phrase."

/**
 * Traduit une `AiError` en `HttpException` pour que la passerelle garde le même
 * contrat d'erreur que le reste du framework : `error`, `statusCode`,
 * `errorCode`, `message`. Sans cela, un modèle inconnu ou une injection de
 * prompt remonterait en `500` opaque alors que le module publie déjà un statut
 * stable (`AI-2007_MODEL_NOT_FOUND` → `404`,
 * `AI-5004_INJECTION_DETECTED` → `422`).
 */
async function translate<T>(action: () => Promise<T>): Promise<T> {
    try {
        return await action()
    } catch (error) {
        if (isAiError(error)) {
            throw new HttpException(error.message, error.status as HttpStatus, error.code)
        }
        throw error
    }
}

@Controllable("/ai")
export class AiController {
    /**
     * `POST /api/ai/chat` — le corps accepte un `prompt` libre et un `model`
     * optionnel. Le cache est actif par défaut : la seconde requête identique
     * renvoie `cached: true` et n'appelle pas le provider.
     */
    @Post("/chat")
    async chat(@Body() body: ChatBody = {}) {
        const ai = AiRuntime.require()
        const model = body.model?.trim() || undefined

        const result = await translate(() => ai.gateway.chat({
            prompt: body.prompt?.trim() || DEFAULT_PROMPT,
            ...(model ? {model} : {}),
            cache: true,
            explain: true,
        }))

        return {
            content: result.content,
            provider: result.provider,
            model: result.model,
            cached: result.cached,
            route: result.route?.selected ?? null,
            usage: result.usage,
            cost: result.cost,
            guardrails: result.guardrails.map(decision => ({
                rule: decision.rule,
                allowed: decision.allowed,
                action: decision.action,
            })),
        }
    }

    /**
     * `GET /api/ai/route?prompt=…&model=…` — expose la décision de routage sans
     * appeler le provider (`explain`). C'est le même moteur que `chat`, donc la
     * route affichée ici est celle qui sera réellement sélectionnée.
     */
    @Get("/route")
    async route(@Query("prompt") prompt?: string, @Query("model") model?: string) {
        const ai = AiRuntime.require()

        const decision = await translate(() => ai.routeExplain({
            capability: "chat",
            prompt: prompt?.trim() || DEFAULT_PROMPT,
            ...(model?.trim() ? {model: model.trim()} : {}),
        }))

        return {
            selected: decision.selected,
            provider: decision.provider,
            capability: decision.capability,
            reason: decision.reason,
            estimatedCost: decision.estimatedCost,
            currency: decision.currency,
            fallback: decision.fallback,
            degraded: decision.degraded,
            candidates: decision.candidates.length,
            policy: decision.policy,
            policyVersion: decision.policyVersion,
        }
    }

    /**
     * `GET /api/ai/usage` — agrégat append-only alimenté par chaque appel
     * facturable. Un hit de cache augmente `avoidedCost` sans créer de coût.
     */
    @Get("/usage")
    async usage() {
        return translate(() => AiRuntime.require().usage.summary())
    }

    @Get("/models")
    async models() {
        const ai = AiRuntime.require()
        const models = await ai.listModels()
        return {
            count: models.length,
            providers: [...new Set(models.map(model => model.provider))],
        }
    }

    @Get("/health")
    async health() {
        return translate(() => AiRuntime.require().health())
    }
}

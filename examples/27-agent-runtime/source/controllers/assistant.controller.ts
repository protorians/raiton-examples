import {
    AgentError,
    AgentRegistry,
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Post,
} from "raiton/framework"
import {AssistantService} from "../assistant/assistant.service.ts"

interface AskInput {
    message?: string
    maxSteps?: number
}

/**
 * Plafond de sécurité du contrôleur.
 *
 * Il est aligné sur `agents.maxSteps` de `raiton.config.ts` : une valeur hors
 * bornes est refusée avant d'atteindre le runtime, donc avant tout appel
 * provider.
 */
const MAX_STEPS = 8

@Controllable("/assistant")
export class AssistantController {
    constructor(@Inject(AssistantService) private readonly assistant: AssistantService) {
    }

    @Get("/agents")
    agents() {
        return {
            agents: AgentRegistry.list().map((agent) => ({
                name: agent.name,
                description: agent.description,
                model: agent.model,
                tools: (agent.tools ?? []).map((tool) => typeof tool === "string" ? tool : tool.name),
            })),
        }
    }

    /**
     * `GET /api/assistant/agents/:name`
     *
     * The list route is intentionally compact. The detail route exposes the
     * instructions, tool descriptions and guardrail names that actually drive
     * the run, which is what you need when a prompt behaves unexpectedly.
     */
    @Get("/agents/:name")
    agent(@Param("name") name: string) {
        const agent = AgentRegistry.get(name)
        if (!agent) {
            throw new HttpException(
                `Agent inconnu : ${name}`,
                HttpStatus.NOT_FOUND,
                "AGENT_NOT_FOUND",
            )
        }

        return {
            name: agent.name,
            description: agent.description,
            instructions: agent.instructions,
            model: agent.model,
            provider: agent.provider,
            maxSteps: agent.maxSteps,
            tools: (agent.tools ?? []).map((tool) => typeof tool === "string"
                ? {name: tool}
                : {name: tool.name, description: tool.description}),
            guardrails: (agent.guardrails ?? []).map((guardrail) => guardrail.name),
        }
    }

    /**
     * `POST /api/assistant/guardrails/check`
     *
     * Preflight route: it runs the `before-run` guardrails and returns their
     * decision. A blocked message is a normal `200` here because the request
     * itself succeeded; `/assistant` is the route that maps a block to `422`.
     */
    @Post("/guardrails/check")
    async checkGuardrails(@Body() input: AskInput) {
        const message = this.requireMessage(input)
        return this.assistant.checkGuardrails(message)
    }

    /**
     * `GET /api/assistant/usage`
     *
     * Cumulative token ledger of the runtime. Only successful runs are
     * recorded: a guardrail block (`422`) and a step-budget exhaustion (`422`)
     * leave no line, which makes the counter safe to use for quotas.
     */
    @Get("/usage")
    usage() {
        return this.assistant.usageSummary()
    }

    @Post("/")
    async ask(@Body() input: AskInput) {
        const message = this.requireMessage(input)
        const maxSteps = this.optionalMaxSteps(input)

        try {
            const {result, trace} = await this.assistant.ask(message, {maxSteps})

            return {
                runId: result.runId,
                agent: result.agent,
                output: result.output,
                usage: result.usage,
                steps: result.steps.map((step) => ({
                    index: step.index,
                    finishReason: step.response.finishReason,
                    toolCalls: step.toolCalls?.map((entry) => ({
                        name: entry.call.name,
                        result: entry.result,
                        error: entry.error,
                    })),
                })),
                trace: trace.map((event) => event.type),
            }
        } catch (error) {
            // A guardrail rejection or an exhausted step budget is a client
            // error, not a runtime crash. The raw `AgentError` would surface
            // as a generic `500`.
            if (error instanceof AgentError) {
                if (error.code === "AGENT_GUARDRAIL_BLOCKED" || error.code === "AGENT_MAX_STEPS") {
                    throw new HttpException(
                        error.message,
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        error.code,
                    )
                }
            }
            throw error
        }
    }

    private requireMessage(input: AskInput): string {
        if (!input?.message?.trim()) {
            throw new HttpException(
                "Le champ message est requis",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }
        return input.message.trim()
    }

    private optionalMaxSteps(input: AskInput): number | undefined {
        if (input?.maxSteps === undefined) return undefined
        if (!Number.isInteger(input.maxSteps) || input.maxSteps < 1 || input.maxSteps > MAX_STEPS) {
            throw new HttpException(
                `maxSteps doit être un entier entre 1 et ${MAX_STEPS}`,
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }
        return input.maxSteps
    }
}

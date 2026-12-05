import {Body, Controllable, Get, HttpException, HttpStatus, Param, Post} from "raiton/framework"
import {AgentRuntime, isAgentError, type AgentKernel, type AgentRunResult} from "@raiton/agents"
import {SupportAgent} from "../agents/support.agent.ts"

/** Objectif de repli quand `goal` est absent ou vide après `trim()`. */
const DEFAULT_GOAL = "Où est ma commande A-42 ?"

/** Plafond du planning par défaut (`raiton.config.ts` → agents.planning). */
const MAX_STEPS_CEILING = 8

interface SupportBody {
    goal?: string
    maxSteps?: number
    idempotencyKey?: string
}

interface ApprovalBody {
    decision?: "approved" | "denied"
    decidedBy?: string
    reason?: string
}

const defined = new WeakSet<AgentKernel>()

/**
 * Le harvest est idempotent par kernel : `defineArtifact()` enregistre la
 * classe `@Agent()` et ses tools une seule fois, quel que soit le nombre de
 * requêtes. Le nom du run est dérivé du nom de classe (`SupportAgent` →
 * `support`).
 */
async function ensureAgent(kernel: AgentKernel): Promise<string> {
    if (!defined.has(kernel)) {
        await kernel.defineArtifact({SupportAgent}, "support.agent.ts")
        defined.add(kernel)
    }
    return SupportAgent.name.toLowerCase().replace(/agent$/, "")
}

/**
 * Enveloppe stable : elle expose le statut terminal du run, le code d'erreur
 * du domaine (`AGENT-XXXX_*`) et l'usage. Le run est journalisé dans
 * l'adaptateur, donc `errorCode` reste relisible après un échec.
 */
function envelope(result: AgentRunResult) {
    return {
        status: result.run.status,
        goal: result.run.goal,
        result: result.result ?? null,
        errorCode: result.run.errorCode ?? null,
        approval: result.approval
            ? {
                id: result.approval.id,
                status: result.approval.status,
                toolName: result.approval.toolName,
                expiresAt: result.approval.expiresAt,
            }
            : null,
        usage: {
            turns: result.run.turnCount ?? 0,
            toolCalls: result.run.toolCallCount,
            tokens: result.run.tokens,
            steps: result.steps.length,
        },
        steps: result.steps.map(step => ({
            index: step.index,
            type: step.type,
            content: step.content,
            toolName: step.toolName ?? null,
            decision: step.decision ?? null,
        })),
        traceId: result.trace?.id ?? null,
    }
}

/** Traduit une erreur du domaine en réponse HTTP avec le même code stable. */
function rethrow(error: unknown): never {
    if (isAgentError(error)) {
        throw new HttpException(error.message, error.status, error.code)
    }
    throw error
}

@Controllable("/agents")
export class AgentsController {
    /**
     * `POST /api/agents/support`
     *
     * - `goal` vide ou blanc retombe sur `DEFAULT_GOAL` ; la valeur renvoyée
     *   est toujours la version `trim()` utilisée par le run.
     * - `maxSteps` remplace le budget de l'artefact pour ce run uniquement
     *   (1–8). Trop bas, le run se termine en `failed` avec
     *   `LOOP_LIMIT_EXCEEDED`.
     * - `idempotencyKey` rejoue la même réponse pour le même payload et
     *   renvoie `409 IDEMPOTENCY_CONFLICT` pour un payload différent.
     */
    @Post("/support")
    async support(@Body() body: SupportBody) {
        const goal = body?.goal
        if (goal !== undefined && typeof goal !== "string") {
            throw new HttpException("goal must be a string", HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_GOAL")
        }

        const maxSteps = body?.maxSteps
        if (maxSteps !== undefined && (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > MAX_STEPS_CEILING)) {
            throw new HttpException(
                `maxSteps must be an integer between 1 and ${MAX_STEPS_CEILING}`,
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_MAX_STEPS",
            )
        }

        const idempotencyKey = body?.idempotencyKey
        if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || !idempotencyKey.trim())) {
            throw new HttpException(
                "idempotencyKey must be a non-empty string",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_IDEMPOTENCY_KEY",
            )
        }

        const kernel = AgentRuntime.require()
        const name = await ensureAgent(kernel)

        try {
            const outcome = await kernel.run(name, {
                goal: goal?.trim() || DEFAULT_GOAL,
                ...(maxSteps !== undefined ? {budget: {maxSteps}} : {}),
                ...(idempotencyKey !== undefined ? {idempotencyKey: idempotencyKey.trim()} : {}),
            })
            return envelope(outcome)
        } catch (error) {
            rethrow(error)
        }
    }

    /**
     * `GET /api/agents/support`
     *
     * Relit la définition enregistrée dans le registry : identité, tools
     * autorisés, budget, planning et politique d'approbation. C'est le
     * pendant HTTP de `raiton agent inspect support`.
     */
    @Get("/support")
    async definition() {
        const kernel = AgentRuntime.require()
        const name = await ensureAgent(kernel)
        const agent = (await kernel.listAgents()).find(candidate => candidate.name === name)

        if (!agent) {
            throw new HttpException(
                `Agent introuvable : ${name}`,
                HttpStatus.NOT_FOUND,
                "AGENT_NOT_FOUND",
            )
        }

        return {
            name: agent.name,
            version: agent.version,
            status: agent.status,
            description: agent.description,
            instructions: agent.instructions,
            tools: agent.tools,
            planning: agent.planning,
            budget: agent.budget,
            approval: agent.approval.requiredFor,
        }
    }

    /**
     * `POST /api/agents/approvals/:id`
     *
     * Reprend un run `awaiting_approval`. Rejouer la même décision est
     * idempotent et renvoie le run courant ; une décision opposée est un
     * conflit `APPROVAL_ALREADY_DECIDED` (409). Un identifiant inconnu reste
     * un 404 du domaine.
     */
    @Post("/approvals/:id")
    async decide(@Param("id") id: string, @Body() body: ApprovalBody) {
        const decision = body?.decision
        if (decision !== "approved" && decision !== "denied") {
            throw new HttpException(
                "decision must be \"approved\" or \"denied\"",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_DECISION",
            )
        }

        try {
            const outcome = await AgentRuntime.require().approve(id, {
                decision,
                decidedBy: body.decidedBy ?? "operator",
                reason: body.reason ?? null,
            })
            return envelope(outcome)
        } catch (error) {
            rethrow(error)
        }
    }

    @Get("/health")
    async health() {
        return AgentRuntime.require().health()
    }
}

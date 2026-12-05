import {LifetimeEnum} from "@protorians/core"
import {agentFromConstruct, Injectable} from "raiton/framework"
import {AgentRuntime} from "raiton/framework"
import type {
    AgentGuardrailContext,
    AgentRunResult,
    AgentTraceEvent,
} from "raiton/types"
import type {AiUsage, AiUsageRecord} from "raiton/types"
import {demoProvider} from "../ai/demo.provider.ts"
import {SupportAgent} from "../agents/support.agent.ts"

export interface AssistantRun {
    result: AgentRunResult
    trace: AgentTraceEvent[]
}

export interface AssistantRunOptions {
    /** Plafond de tours provider.outil pour ce run (1–8 côté contrôleur). */
    maxSteps?: number
}

export interface GuardrailReport {
    allowed: boolean
    blockedBy: string | null
    reason: string | null
}

export interface UsageSummary {
    agent: string
    runs: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    lastRunAt: string | null
}

/**
 * Composition root du runtime d'agent. Le provider est injecté dans le
 * constructor : un test ou un autre module peut le remplacer sans toucher au
 * contrôleur.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class AssistantService {
    private readonly runtime = new AgentRuntime({
        provider: demoProvider,
        maxSteps: 4,
    })

    private readonly definition = agentFromConstruct(SupportAgent)

    async ask(message: string, options: AssistantRunOptions = {}): Promise<AssistantRun> {
        const trace: AgentTraceEvent[] = []
        const result = await this.runtime.run(this.definition, message, {
            model: "demo-1",
            // `maxSteps` est un plafond par run : à 1, un provider qui demande
            // un outil ne peut jamais produire de réponse finale et le runtime
            // lève `AGENT_MAX_STEPS`.
            ...(options.maxSteps ? {maxSteps: options.maxSteps} : {}),
            onTrace: (event) => {
                trace.push(event)
            },
        })

        return {result, trace}
    }

    /**
     * Comptabilité d'usage du runtime (`AgentRuntime.usage`).
     *
     * Le store par défaut est un `MemoryAiUsageStore` : chaque run accepté y
     * laisse une ligne (runId, modèle, tokens). Un run bloqué par un guardrail
     * ou par le plafond d'étapes n'en laisse aucune.
     */
    usageSummary(): UsageSummary {
        const records = this.runtime.usage.list({agent: this.definition.name}) as AiUsageRecord[]
        const total = this.runtime.usage.total({agent: this.definition.name}) as AiUsage

        return {
            agent: this.definition.name,
            runs: records.length,
            promptTokens: total.promptTokens,
            completionTokens: total.completionTokens,
            totalTokens: total.totalTokens,
            lastRunAt: records.at(-1)?.at ?? null,
        }
    }

    /**
     * Evaluate only the `before-run` guardrails, without calling the provider.
     *
     * The runtime performs the same check before every run. Exposing it as a
     * preflight keeps HTTP clients from treating a blocked request as a server
     * failure: they can patch the message before spending a model call.
     */
    async checkGuardrails(message: string): Promise<GuardrailReport> {
        const context: AgentGuardrailContext = {
            agent: this.definition,
            runId: `guardrail_check_${Date.now()}`,
            phase: "before-run",
            input: message,
        }

        for (const guardrail of this.definition.guardrails ?? []) {
            const decision = await guardrail.check(context)
            if (decision && decision.allowed === false) {
                return {
                    allowed: false,
                    blockedBy: guardrail.name,
                    reason: decision.reason ?? null,
                }
            }
        }

        return {allowed: true, blockedBy: null, reason: null}
    }
}

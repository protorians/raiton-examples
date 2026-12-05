import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    agentFromConstruct,
    AgentRegistry,
    AgentRuntime,
    createAgentHarness,
    createScriptedProvider,
    defineAgent,
    MemoryAgentMemory,
} from "raiton/framework"
import type {AgentTraceEvent} from "raiton/types"
import {demoProvider} from "../source/ai/demo.provider.ts"
import {SUPPORT_MAX_INPUT_LENGTH, SupportAgent} from "../source/agents/support.agent.ts"
import {AssistantController} from "../source/controllers/assistant.controller.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

const definition = agentFromConstruct(SupportAgent)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

describe("27 — agent runtime (framework)", () => {
    describe("définition d'agent", () => {
        it("expose un agent de classe, son outil et ses guardrails dans l'ordre de déclaration", () => {
            expect(definition.name).toBe("support")
            expect(definition.description).toBe("Assistant de suivi de commande")
            expect(definition.instructions).toContain("lookup-order")
            expect(definition.model).toBe("demo-1")
            expect(definition.provider).toBe("demo")
            expect(definition.maxSteps).toBe(4)
            expect(definition.tools?.map((tool: any) => tool.name)).toEqual(["lookup-order"])
            expect(definition.guardrails?.map((guardrail) => guardrail.name)).toEqual([
                "no-secrets",
                "input-budget",
            ])
            expect(AgentRegistry.get("support")).toBeDefined()
            expect(AgentRegistry.get("SUPPORT")).toBeUndefined()
        })
    })

    describe("exécution", () => {
        it("exécute le cycle outil puis réponse finale et collecte les traces dans l'ordre", async () => {
            const trace: AgentTraceEvent[] = []
            const runtime = new AgentRuntime({provider: demoProvider})

            const result = await runtime.run(definition, "Où est la commande order_42 ?", {
                onTrace: (event) => {
                    trace.push(event)
                },
            })

            expect(result.agent).toBe("support")
            expect(result.runId).toMatch(UUID)
            expect(result.output).toBe("La commande order_42 est shipped (transporteur : Colissimo).")
            expect(result.steps).toHaveLength(2)
            expect(result.steps[0].index).toBe(0)
            expect(result.steps[0].response.finishReason).toBe("tool-calls")
            expect(result.steps[0].toolCalls?.[0].call.name).toBe("lookup-order")
            expect(result.steps[0].toolCalls?.[0].call.arguments).toEqual({id: "order_42"})
            expect(result.steps[0].toolCalls?.[0].result).toEqual({
                id: "order_42",
                status: "shipped",
                carrier: "Colissimo",
            })
            expect(result.steps[1].response.finishReason).toBe("stop")
            // 20+28 tokens de prompt, 8+16 de completion : le provider est déterministe.
            expect(result.usage).toEqual({
                promptTokens: 48,
                completionTokens: 24,
                totalTokens: 72,
            })
            expect(trace.map((event) => event.type)).toEqual([
                "run.start",
                "step.start",
                "provider.response",
                "tool.start",
                "tool.end",
                "step.start",
                "provider.response",
                "run.end",
            ])
            expect(trace.at(-1)?.type).toBe("run.end")
        })

        it("répond en un seul tour quand aucun outil n'est demandé", async () => {
            const trace: AgentTraceEvent[] = []
            const runtime = new AgentRuntime({provider: demoProvider})

            const result = await runtime.run(definition, "Bonjour", {
                onTrace: (event) => {
                    trace.push(event)
                },
            })

            expect(result.steps).toHaveLength(1)
            expect(result.steps[0].toolCalls).toBeUndefined()
            expect(result.output).toBe(
                "Je peux consulter une commande si vous me donnez son identifiant.",
            )
            expect(trace.map((event) => event.type)).toEqual([
                "run.start",
                "step.start",
                "provider.response",
                "run.end",
            ])
        })

        it("transmet l'identifiant inconnu et laisse le service répondre `unknown`", async () => {
            const runtime = new AgentRuntime({provider: demoProvider})

            const unknown = await runtime.run(definition, "Où est la commande order_99 ?")

            expect(unknown.steps[0].toolCalls?.[0].call.arguments).toEqual({id: "order_99"})
            expect(unknown.steps[0].toolCalls?.[0].result).toEqual({
                id: "order_99",
                status: "unknown",
            })
            expect(unknown.output).toBe("La commande order_99 est unknown.")
        })

        it("échoue avec AGENT_MAX_STEPS quand le budget ne permet pas la réponse finale", async () => {
            const runtime = new AgentRuntime({provider: demoProvider})

            await expect(
                runtime.run(definition, "Où est la commande order_42 ?", {maxSteps: 1}),
            ).rejects.toMatchObject({
                name: "AgentError",
                code: "AGENT_MAX_STEPS",
                message: 'Agent "support" did not produce a final answer after 1 step(s)',
                details: {agent: "support", maxSteps: 1},
            })
        })

        it("rejoue un run avec la même entrée de façon déterministe", async () => {
            const runtime = new AgentRuntime({provider: demoProvider})

            const first = await runtime.run(definition, "Où est la commande order_43 ?")
            const second = await runtime.run(definition, "Où est la commande order_43 ?")

            expect(second.output).toBe(first.output)
            expect(second.steps[0].toolCalls?.[0].result).toEqual(first.steps[0].toolCalls?.[0].result)
            expect(second.runId).not.toBe(first.runId)
        })
    })

    describe("guardrails et mémoire", () => {
        it("bloque un guardrail avant l'appel au provider", async () => {
            const runtime = new AgentRuntime({provider: demoProvider})

            await expect(
                runtime.run(definition, "Voici mon secret : 1234"),
            ).rejects.toMatchObject({
                name: "AgentError",
                code: "AGENT_GUARDRAIL_BLOCKED",
                details: {
                    guardrail: "no-secrets",
                    phase: "before-run",
                    reason: "Les secrets ne doivent jamais être envoyés au modèle.",
                },
            })
        })

        it("accepte exactement 280 caractères et refuse le 281e", async () => {
            const atBoundary = definition.guardrails!.find((guardrail) => guardrail.name === "input-budget")!

            expect(await atBoundary.check({
                agent: definition,
                runId: "boundary-ok",
                phase: "before-run",
                input: "a".repeat(SUPPORT_MAX_INPUT_LENGTH),
            })).toEqual({allowed: true})

            expect(await atBoundary.check({
                agent: definition,
                runId: "boundary-ko",
                phase: "before-run",
                input: "a".repeat(SUPPORT_MAX_INPUT_LENGTH + 1),
            })).toEqual({
                allowed: false,
                reason: "Le message dépasse 280 caractères.",
            })
        })

        it("ignore le budget d'entrée hors phase before-run", async () => {
            const budget = definition.guardrails!.find((guardrail) => guardrail.name === "input-budget")!

            expect(await budget.check({
                agent: definition,
                runId: "phase-tool",
                phase: "before-tool",
                toolInput: {id: "order_42"},
            })).toEqual({allowed: true})
        })

        it("applique le premier guardrail déclaré : un secret long reste attribué à no-secrets", async () => {
            const runtime = new AgentRuntime({provider: demoProvider})

            await expect(
                runtime.run(definition, `${"a".repeat(300)} secret`),
            ).rejects.toMatchObject({
                code: "AGENT_GUARDRAIL_BLOCKED",
                details: {guardrail: "no-secrets", phase: "before-run"},
            })
        })

        it("fournit un harness isolé et une mémoire bornée pour les tests", async () => {
            const harness = createAgentHarness(createScriptedProvider([{
                model: "scripted",
                message: {role: "assistant", content: "Bonjour depuis le harness"},
            }]))
            const echo = defineAgent({
                name: "echo",
                instructions: "Réponds simplement.",
            }, {register: false})

            const result = await harness.runtime.run(echo, "Bonjour")

            expect(result.output).toBe("Bonjour depuis le harness")
            expect(result.steps).toHaveLength(1)
            expect(harness.usage.list()).toHaveLength(1)
            expect(harness.usage.total().totalTokens).toBe(0)
            expect(harness.store.get("echo")).toBeUndefined()

            const memory = new MemoryAgentMemory(2)
            memory.save({
                agent: echo,
                messages: [
                    {role: "system", content: "sys"},
                    {role: "user", content: "a"},
                    {role: "assistant", content: "b"},
                ],
                output: "b",
            })

            // `save()` remplace l'historique : les messages `system` sont
            // filtrés puis la fenêtre garde les `limit` derniers messages.
            expect(memory.load({agent: echo}).map((message) => message.content))
                .toEqual(["a", "b"])

            memory.save({
                agent: echo,
                messages: [
                    {role: "user", content: "c"},
                    {role: "assistant", content: "d"},
                    {role: "user", content: "e"},
                ],
                output: "e",
            })
            expect(memory.load({agent: echo}).map((message) => message.content))
                .toEqual(["d", "e"])

            memory.clear("echo")
            expect(memory.load({agent: echo})).toEqual([])
        })
    })

    describe("surface HTTP", () => {
        it("liste les agents et détaille instructions, outils et guardrails", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const agents = await request(app, "GET", "/api/assistant/agents")
            expect(agents.statusCode).toBe(200)
            expect(agents.body.agents).toEqual([{
                name: "support",
                description: "Assistant de suivi de commande",
                model: "demo-1",
                tools: ["lookup-order"],
            }])

            const detail = await request(app, "GET", "/api/assistant/agents/support")
            expect(detail.statusCode).toBe(200)
            expect(detail.body).toEqual({
                name: "support",
                description: "Assistant de suivi de commande",
                instructions: definition.instructions,
                model: "demo-1",
                provider: "demo",
                maxSteps: 4,
                tools: [{
                    name: "lookup-order",
                    description: "Retourne le statut et le transporteur d'une commande",
                }],
                guardrails: ["no-secrets", "input-budget"],
            })

            const unknownAgent = await request(app, "GET", "/api/assistant/agents/missing")
            expect(unknownAgent.statusCode).toBe(404)
            expect(unknownAgent.body).toMatchObject({
                error: true,
                code: "AGENT_NOT_FOUND",
                errorCode: "AGENT_NOT_FOUND",
                statusCode: 404,
                message: "Agent inconnu : missing",
            })
            expect(unknownAgent.body.requestId).toBeString()

            const caseSensitive = await request(app, "GET", "/api/assistant/agents/SUPPORT")
            expect(caseSensitive.statusCode).toBe(404)
            expect(caseSensitive.body.errorCode).toBe("AGENT_NOT_FOUND")
        })

        it("répond 405 avec les verbes autorisés sur les chemins connus", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const onAsk = await request(app, "GET", "/api/assistant")
            expect(onAsk.statusCode).toBe(405)
            expect(onAsk.body).toMatchObject({
                error: true,
                code: "METHOD_NOT_ALLOWED",
                statusCode: 405,
                allowed: ["POST"],
            })

            const onAgents = await request(app, "POST", "/api/assistant/agents", {})
            expect(onAgents.statusCode).toBe(405)
            expect(onAgents.body.allowed).toEqual(["GET"])
        })

        it("préflighte les guardrails en 200, avec borne à 280 caractères", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const allowed = await request(app, "POST", "/api/assistant/guardrails/check", {
                message: "Où est la commande order_42 ?",
            })
            expect(allowed.statusCode).toBe(200)
            expect(allowed.body).toEqual({
                allowed: true,
                blockedBy: null,
                reason: null,
            })

            const blocked = await request(app, "POST", "/api/assistant/guardrails/check", {
                message: "Voici mon secret : 1234",
            })
            expect(blocked.statusCode).toBe(200)
            expect(blocked.body).toEqual({
                allowed: false,
                blockedBy: "no-secrets",
                reason: "Les secrets ne doivent jamais être envoyés au modèle.",
            })

            const atBoundary = await request(app, "POST", "/api/assistant/guardrails/check", {
                message: "a".repeat(280),
            })
            expect(atBoundary.body.allowed).toBe(true)

            const overBudget = await request(app, "POST", "/api/assistant/guardrails/check", {
                message: "a".repeat(281),
            })
            expect(overBudget.body).toEqual({
                allowed: false,
                blockedBy: "input-budget",
                reason: "Le message dépasse 280 caractères.",
            })

            const invalid = await request(app, "POST", "/api/assistant/guardrails/check", {})
            expect(invalid.statusCode).toBe(400)
            expect(invalid.body.errorCode).toBe("VALIDATION_ERROR")
        })

        it("exécute l'agent en HTTP et renvoie runId, usage, étapes et traces", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const answer = await request(app, "POST", "/api/assistant", {
                message: "Où est la commande order_42 ?",
            })
            expect(answer.statusCode).toBe(200)
            expect(answer.body.runId).toMatch(UUID)
            expect(answer.body.agent).toBe("support")
            expect(answer.body.output).toBe(
                "La commande order_42 est shipped (transporteur : Colissimo).",
            )
            expect(answer.body.usage).toEqual({
                promptTokens: 48,
                completionTokens: 24,
                totalTokens: 72,
            })
            expect(answer.body.steps).toEqual([
                {
                    index: 0,
                    finishReason: "tool-calls",
                    toolCalls: [{
                        name: "lookup-order",
                        result: {id: "order_42", status: "shipped", carrier: "Colissimo"},
                    }],
                },
                {index: 1, finishReason: "stop"},
            ])
            expect(answer.body.trace).toContain("tool.start")
            expect(answer.body.trace.at(-1)).toBe("run.end")
        })

        it("mappe un guardrail bloqué et un budget épuisé en 422", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const rejected = await request(app, "POST", "/api/assistant", {
                message: "Voici mon secret : 1234",
            })
            expect(rejected.statusCode).toBe(422)
            expect(rejected.body).toMatchObject({
                error: true,
                code: "AGENT_GUARDRAIL_BLOCKED",
                errorCode: "AGENT_GUARDRAIL_BLOCKED",
                statusCode: 422,
            })

            const exhausted = await request(app, "POST", "/api/assistant", {
                message: "Où est la commande order_42 ?",
                maxSteps: 1,
            })
            expect(exhausted.statusCode).toBe(422)
            expect(exhausted.body).toMatchObject({
                error: true,
                code: "AGENT_MAX_STEPS",
                errorCode: "AGENT_MAX_STEPS",
                statusCode: 422,
                message: 'Agent "support" did not produce a final answer after 1 step(s)',
            })

            const accepted = await request(app, "POST", "/api/assistant", {
                message: "Où est la commande order_42 ?",
                maxSteps: 2,
            })
            expect(accepted.statusCode).toBe(200)
            expect(accepted.body.steps).toHaveLength(2)
        })

        it("refuse les bornes maxSteps invalides avant tout appel provider", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            for (const maxSteps of [0, 9, 1.5, -1, "3"]) {
                const reply = await request(app, "POST", "/api/assistant", {
                    message: "Où est la commande order_42 ?",
                    maxSteps,
                })
                expect(reply.statusCode).toBe(400)
                expect(reply.body).toMatchObject({
                    error: true,
                    code: "VALIDATION_ERROR",
                    errorCode: "VALIDATION_ERROR",
                    statusCode: 400,
                    message: "maxSteps doit être un entier entre 1 et 8",
                })
            }

            const missing = await request(app, "POST", "/api/assistant", {})
            expect(missing.statusCode).toBe(400)
            expect(missing.body.message).toBe("Le champ message est requis")

            const blank = await request(app, "POST", "/api/assistant", {message: "   "})
            expect(blank.statusCode).toBe(400)
            expect(blank.body.errorCode).toBe("VALIDATION_ERROR")
        })

        it("comptabilise l'usage des seuls runs acceptés", async () => {
            const app = new Application({prefix: "/api"})
            compileController(AssistantController, app)

            const before = await request(app, "GET", "/api/assistant/usage")
            expect(before.statusCode).toBe(200)
            expect(before.body.agent).toBe("support")

            const run = await request(app, "POST", "/api/assistant", {
                message: "Où est la commande order_42 ?",
            })
            expect(run.statusCode).toBe(200)

            const after = await request(app, "GET", "/api/assistant/usage")
            expect(after.body.runs).toBe(before.body.runs + 1)
            expect(after.body.totalTokens).toBe(before.body.totalTokens + 72)
            expect(after.body.promptTokens).toBe(before.body.promptTokens + 48)
            expect(after.body.completionTokens).toBe(before.body.completionTokens + 24)
            expect(after.body.totalTokens).toBe(
                after.body.promptTokens + after.body.completionTokens,
            )
            expect(Number.isNaN(Date.parse(after.body.lastRunAt))).toBe(false)

            await request(app, "POST", "/api/assistant", {message: "Voici mon secret"})
            const blocked = await request(app, "POST", "/api/assistant", {
                message: "Où est la commande order_42 ?",
                maxSteps: 1,
            })
            expect(blocked.statusCode).toBe(422)

            const unchanged = await request(app, "GET", "/api/assistant/usage")
            expect(unchanged.body.runs).toBe(after.body.runs)
            expect(unchanged.body.totalTokens).toBe(after.body.totalTokens)
        })
    })
})

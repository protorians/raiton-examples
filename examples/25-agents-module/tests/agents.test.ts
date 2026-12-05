import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    AgentRuntime,
    FakeAgentModel,
    MemoryAgentsAdapter,
    createAgentKernel,
    type AgentModelScriptEntry,
} from "@raiton/agents"
import {AgentsController} from "../source/controllers/agents.controller.ts"

const DEFAULT_GOAL = "Où est ma commande A-42 ?"

/** Réponses scriptées par défaut : un tool, puis la réponse finale. */
const DEFAULT_SCRIPT: AgentModelScriptEntry[] = [
    {thought: "Je consulte la commande.", toolCall: {name: "lookup_order", arguments: {orderId: "A-42"}}},
    {final: "Votre commande A-42 est expédiée."},
]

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

/**
 * Un kernel neuf par test : l'adaptateur mémoire garde les runs, les
 * approbations et l'index du modèle scripté. `AgentRuntime.reset()` évite
 * toute fuite d'état entre les cas.
 */
function createApp(script: AgentModelScriptEntry[] = DEFAULT_SCRIPT) {
    AgentRuntime.reset()
    const kernel = createAgentKernel({mode: "single"}, {
        adapter: new MemoryAgentsAdapter(),
        model: new FakeAgentModel(script),
    })
    AgentRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(AgentsController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

afterEach(() => {
    AgentRuntime.reset()
})

describe("25 — module @raiton/agents", () => {
    describe("POST /api/agents/support", () => {
        it("exécute un agent et son tool, puis renvoie une enveloppe exacte", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: "Où est ma commande A-42 ?",
            })

            expect(reply.statusCode).toBe(200)
            expect(Object.keys(reply.body).sort()).toEqual([
                "approval",
                "errorCode",
                "goal",
                "result",
                "status",
                "steps",
                "traceId",
                "usage",
            ])
            expect(reply.body.status).toBe("completed")
            expect(reply.body.result).toBe("Votre commande A-42 est expédiée.")
            expect(reply.body.errorCode).toBeNull()
            expect(reply.body.approval).toBeNull()
            expect(reply.body.traceId).toBeString()
        })

        it("ordonne les étapes thought → tool → observation → final", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
            })

            expect(reply.body.steps.map((step: any) => step.type)).toEqual([
                "thought",
                "tool",
                "observation",
                "final",
            ])
            expect(reply.body.steps.map((step: any) => step.index)).toEqual([0, 1, 2, 3])

            const tool = reply.body.steps[1]
            expect(tool.toolName).toBe("lookup_order")
            expect(tool.decision).toBe("allowed")
            expect(reply.body.steps[3].content).toBe("Votre commande A-42 est expédiée.")
        })

        it("compte les tours de modèle et les appels d'outil dans l'usage", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
            })

            // Deux tours de modèle (tool puis final), un seul appel d'outil,
            // quatre lignes de trace. Le script ne déclare aucun token.
            expect(reply.body.usage).toEqual({turns: 2, toolCalls: 1, tokens: 0, steps: 4})
        })

        it("retombe sur l'objectif par défaut quand goal est absent", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.goal).toBe(DEFAULT_GOAL)
        })

        it("traite un goal blanc comme absent et renvoie la valeur trim()", async () => {
            const blank = await request(createApp(), "POST", "/api/agents/support", {goal: "   "})
            expect(blank.body.goal).toBe(DEFAULT_GOAL)

            const padded = await request(createApp(), "POST", "/api/agents/support", {
                goal: `  ${DEFAULT_GOAL}  `,
            })
            expect(padded.body.goal).toBe(DEFAULT_GOAL)
        })

        it("refuse un goal non textuel en 422", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {goal: 42})

            expect(reply.statusCode).toBe(422)
            expect(reply.body.error).toBe(true)
            expect(reply.body.errorCode).toBe("INVALID_GOAL")
            expect(reply.body.message).toBe("goal must be a string")
        })

        it("ne monte pas de route plus profonde", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support/extra", {})

            expect(reply.statusCode).toBe(404)
            expect(reply.body.code).toBe("NOT_FOUND")
        })
    })

    describe("budget de planning", () => {
        it("termine en failed avec LOOP_LIMIT_EXCEEDED quand maxSteps = 1", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
                maxSteps: 1,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.status).toBe("failed")
            expect(reply.body.result).toBeNull()
            expect(reply.body.errorCode).toBe("AGENT-4003_LOOP_LIMIT_EXCEEDED")
            expect(reply.body.usage.turns).toBe(1)
            expect(reply.body.usage.toolCalls).toBe(1)

            const last = reply.body.steps.at(-1)
            expect(last.type).toBe("error")
            expect(last.content).toStartWith("AGENT-4003_LOOP_LIMIT_EXCEEDED:")
        })

        it("accepte la borne haute du budget et complète le run", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
                maxSteps: 8,
            })

            expect(reply.body.status).toBe("completed")
            expect(reply.body.usage.turns).toBe(2)
        })

        it("refuse un maxSteps hors bornes ou non entier en 422", async () => {
            const app = createApp()

            for (const maxSteps of [0, 9, 1.5, "deux" as any]) {
                const reply = await request(app, "POST", "/api/agents/support", {
                    goal: DEFAULT_GOAL,
                    maxSteps,
                })
                expect(reply.statusCode).toBe(422)
                expect(reply.body.errorCode).toBe("INVALID_MAX_STEPS")
            }
        })
    })

    describe("erreurs d'outil", () => {
        it("échoue avec TOOL_INPUT_INVALID quand les arguments violent le schéma", async () => {
            const app = createApp([
                {toolCall: {name: "lookup_order", arguments: {}}},
                {final: "jamais atteint"},
            ])
            const reply = await request(app, "POST", "/api/agents/support", {goal: DEFAULT_GOAL})

            expect(reply.body.status).toBe("failed")
            expect(reply.body.errorCode).toBe("AGENT-3004_TOOL_INPUT_INVALID")
            // Un run en échec conserve l'objectif demandé.
            expect(reply.body.goal).toBe(DEFAULT_GOAL)
            expect(reply.body.steps.at(-1).type).toBe("error")
        })

        it("échoue avec TOOL_NOT_FOUND pour un outil non enregistré", async () => {
            const app = createApp([
                {toolCall: {name: "delete_order", arguments: {orderId: "A-42"}}},
                {final: "jamais atteint"},
            ])
            const reply = await request(app, "POST", "/api/agents/support", {goal: DEFAULT_GOAL})

            expect(reply.body.status).toBe("failed")
            expect(reply.body.errorCode).toBe("AGENT-3001_TOOL_NOT_FOUND")
        })
    })

    describe("idempotence", () => {
        it("rejoue la même réponse pour une clé et un payload identiques", async () => {
            const app = createApp()
            const body = {goal: DEFAULT_GOAL, idempotencyKey: "order-A-42"}

            const first = await request(app, "POST", "/api/agents/support", body)
            const second = await request(app, "POST", "/api/agents/support", body)

            expect(first.body.status).toBe("completed")
            expect(second.body).toEqual(first.body)
            // Le même run est relu, pas réexécuté : une seule trace.
            expect(second.body.traceId).toBe(first.body.traceId)
            expect(second.body.usage).toEqual(first.body.usage)
        })

        it("renvoie 409 IDEMPOTENCY_CONFLICT pour un payload différent", async () => {
            const app = createApp()
            await request(app, "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
                idempotencyKey: "order-A-42",
            })

            const conflict = await request(app, "POST", "/api/agents/support", {
                goal: "Où est ma commande B-7 ?",
                idempotencyKey: "order-A-42",
            })

            expect(conflict.statusCode).toBe(409)
            expect(conflict.body.errorCode).toBe("AGENT-4008_IDEMPOTENCY_CONFLICT")
        })

        it("refuse une clé vide en 422", async () => {
            const reply = await request(createApp(), "POST", "/api/agents/support", {
                goal: DEFAULT_GOAL,
                idempotencyKey: "   ",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("INVALID_IDEMPOTENCY_KEY")
        })
    })

    describe("approbation humaine", () => {
        const REFUND_SCRIPT: AgentModelScriptEntry[] = [
            {thought: "Remboursement demandé.", toolCall: {name: "refund_order", arguments: {orderId: "A-42", amount: 42}}},
            {final: "Remboursement de 42 EUR effectué."},
        ]

        async function pending(app: Application) {
            const reply = await request(app, "POST", "/api/agents/support", {
                goal: "Rembourse la commande A-42",
            })
            return reply.body.approval.id as string
        }

        it("suspend le run en awaiting_approval pour un tool sensible", async () => {
            const reply = await request(createApp(REFUND_SCRIPT), "POST", "/api/agents/support", {
                goal: "Rembourse la commande A-42",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.status).toBe("awaiting_approval")
            expect(reply.body.result).toBeNull()
            expect(reply.body.approval).toMatchObject({
                status: "pending",
                toolName: "refund_order",
            })
            expect(reply.body.approval.id).toBeString()
            expect(reply.body.approval.expiresAt).toBeString()
            expect(reply.body.steps.map((step: any) => step.type)).toEqual(["thought", "approval"])
            // Aucune observation : le tool n'a pas encore été exécuté.
            expect(reply.body.usage.toolCalls).toBe(0)
        })

        it("reprend puis termine le run après approbation", async () => {
            const app = createApp(REFUND_SCRIPT)
            const approvalId = await pending(app)

            const decided = await request(app, "POST", `/api/agents/approvals/${approvalId}`, {
                decision: "approved",
                decidedBy: "ada@example.com",
            })

            expect(decided.statusCode).toBe(200)
            expect(decided.body.status).toBe("completed")
            expect(decided.body.result).toBe("Remboursement de 42 EUR effectué.")
            expect(decided.body.approval).toBeNull()
            expect(decided.body.usage.toolCalls).toBe(1)
            // La reprise ajoute une ligne `decision` (tool ré-autorisé) avant
            // l'exécution effective du tool approuvé.
            expect(decided.body.steps.map((step: any) => step.type)).toEqual([
                "thought",
                "approval",
                "decision",
                "tool",
                "observation",
                "final",
            ])
            expect(decided.body.steps[2].decision).toBe("allowed")
            expect(decided.body.steps[2].toolName).toBe("refund_order")
        })

        it("rejoue la même décision sans réexécuter le tool", async () => {
            const app = createApp(REFUND_SCRIPT)
            const approvalId = await pending(app)

            await request(app, "POST", `/api/agents/approvals/${approvalId}`, {decision: "approved"})
            const replay = await request(app, "POST", `/api/agents/approvals/${approvalId}`, {
                decision: "approved",
            })

            expect(replay.statusCode).toBe(200)
            expect(replay.body.status).toBe("completed")
            expect(replay.body.usage.toolCalls).toBe(1)
        })

        it("refuse une décision opposée avec 409 APPROVAL_ALREADY_DECIDED", async () => {
            const app = createApp(REFUND_SCRIPT)
            const approvalId = await pending(app)

            await request(app, "POST", `/api/agents/approvals/${approvalId}`, {decision: "approved"})
            const conflict = await request(app, "POST", `/api/agents/approvals/${approvalId}`, {
                decision: "denied",
            })

            expect(conflict.statusCode).toBe(409)
            expect(conflict.body.errorCode).toBe("AGENT-5005_APPROVAL_ALREADY_DECIDED")
        })

        it("renvoie 404 pour une approbation inconnue", async () => {
            const reply = await request(createApp(REFUND_SCRIPT), "POST", "/api/agents/approvals/inconnue", {
                decision: "approved",
            })

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("AGENT-5003_APPROVAL_NOT_FOUND")
        })

        it("refuse une décision absente ou inconnue en 422", async () => {
            const reply = await request(createApp(REFUND_SCRIPT), "POST", "/api/agents/approvals/x", {
                decision: "peut-être",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("INVALID_DECISION")
        })
    })

    describe("GET /api/agents/support", () => {
        it("relit la définition harvestée du registry", async () => {
            const reply = await request(createApp(), "GET", "/api/agents/support")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.name).toBe("support")
            expect(reply.body.version).toBe(1)
            expect(reply.body.status).toBe("draft")
            expect(reply.body.tools).toEqual(["lookup_order", "refund_order"])
            expect(reply.body.budget.maxSteps).toBe(4)
            expect(reply.body.budget.maxToolCalls).toBe(2)
            expect(reply.body.budget.maxTokens).toBe(4000)
            expect(reply.body.planning.maxSteps).toBe(8)
            expect(reply.body.approval).toEqual(["refund_order"])
            expect(reply.body.instructions).toBeString()
        })

        it("renvoie 405 pour une méthode non déclarée", async () => {
            const reply = await request(createApp(), "DELETE", "/api/agents/support")

            expect(reply.statusCode).toBe(405)
            expect(reply.body.code).toBe("METHOD_NOT_ALLOWED")
        })
    })

    describe("GET /api/agents/health", () => {
        it("expose la santé du runtime d'agents", async () => {
            const reply = await request(createApp(), "GET", "/api/agents/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toContain("planning")
        })
    })
})

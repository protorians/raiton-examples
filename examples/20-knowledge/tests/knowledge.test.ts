import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    KnowledgeRuntime,
    MemoryKnowledgeAdapter,
    createKnowledgeKernel,
} from "@raiton/knowledge"
import {KnowledgeController} from "../source/controllers/knowledge.controller.ts"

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

function createApp() {
    KnowledgeRuntime.reset()
    const kernel = createKnowledgeKernel({mode: "single"}, {
        adapter: new MemoryKnowledgeAdapter(),
    })
    KnowledgeRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(KnowledgeController, app)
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
    KnowledgeRuntime.reset()
})

describe("20 — module @raiton/knowledge", () => {
    describe("retrieval", () => {
        it("ingère le corpus et retourne des résultats avec citations", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "How many paid vacation days do employees receive?",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.strategy).toBe("hybrid")
            expect(reply.body.fallback).toBeNull()
            expect(reply.body.rerank).toBe(true)
            expect(reply.body.results.length).toBeGreaterThan(0)
            expect(reply.body.results[0].title).toBe("Vacation policy")
            expect(reply.body.results[0].score).toBeGreaterThan(0)
            expect(reply.body.citations.length).toBe(reply.body.results.length)
            expect(reply.body.citations[0].sourceName).toBe("handbook")
            expect(reply.body.citations[0].documentTitle).toBe("Vacation policy")
            expect(reply.body.citations[0].uri).toBe("https://example.com/handbook/vacation")
            expect(reply.body.citations[0].snippet).toBeString()
            expect(reply.body.permissions).toEqual({
                principalId: "ada",
                tenantId: "demo",
                filtered: 0,
                contradictions: [],
                denied: 0,
            })
        })

        it("respecte topK et expose les scores de la stratégie lexicale", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation policy",
                topK: 1,
                strategy: "lexical",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.strategy).toBe("lexical")
            expect(reply.body.topK).toBe(1)
            expect(reply.body.results).toHaveLength(1)
            expect(reply.body.results[0].title).toBe("Vacation policy")
            expect(reply.body.results[0].lexicalScore).toBeGreaterThan(0)
            expect(reply.body.results[0].documentId).toBeString()
        })

        it("compare un score nul à un seuil strict", async () => {
            const app = createApp()
            // `policy` ne figure dans aucun contenu : les scores restent à 0.
            const kept = await request(app, "POST", "/api/knowledge/search", {
                query: "policy",
                threshold: 0,
            })
            const dropped = await request(app, "POST", "/api/knowledge/search", {
                query: "policy",
                threshold: 0.01,
            })

            expect(kept.body.results).toHaveLength(2)
            expect(kept.body.results.every((result: any) => result.score === 0)).toBe(true)
            expect(dropped.body.results).toHaveLength(0)
            expect(dropped.body.citations).toHaveLength(0)
        })

        it("filtre tous les résultats quand le seuil vaut 1", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                threshold: 1,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.threshold).toBe(1)
            expect(reply.body.results).toHaveLength(0)
        })

        it("interroge le store vectoriel sans fallback lexical", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                strategy: "vector",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.strategy).toBe("vector")
            expect(reply.body.fallback).toBeNull()
            expect(reply.body.results[0].title).toBe("Vacation policy")
            expect(reply.body.results[0].vectorScore).toBeGreaterThan(0)
        })
    })

    describe("classification", () => {
        it("ne retourne que les documents du niveau demandé", async () => {
            const app = createApp()
            const confidential = await request(app, "POST", "/api/knowledge/search", {
                query: "authentication",
                classification: "confidential",
            })
            const internal = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                classification: "internal",
            })

            expect(confidential.statusCode).toBe(200)
            expect(confidential.body.results).toHaveLength(1)
            expect(confidential.body.results[0].title).toBe("Security policy")
            expect(confidential.body.citations[0].documentTitle).toBe("Security policy")

            expect(internal.statusCode).toBe(200)
            expect(internal.body.results.map((result: any) => result.title)).toEqual(["Vacation policy"])
        })

        it("retourne un résultat vide sans erreur quand aucun document ne correspond", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                classification: "restricted",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.results).toEqual([])
            expect(reply.body.citations).toEqual([])
        })

        it("rejette un niveau de classification inconnu avec 422", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                classification: "pii",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.code).toBe("KNOWLEDGE_RETRIEVAL_INVALID")
        })
    })

    describe("validations de retrieval", () => {
        it("rejette un topK hors bornes avec 422", async () => {
            const app = createApp()
            const high = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                topK: 50,
            })
            const low = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                topK: 0,
            })

            expect(high.statusCode).toBe(422)
            expect(high.body.code).toBe("KNOWLEDGE_RETRIEVAL_INVALID")
            expect(low.statusCode).toBe(422)
            expect(low.body.code).toBe("KNOWLEDGE_RETRIEVAL_INVALID")
        })

        it("rejette une requête vide avec 422", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/knowledge/search", {query: "   "})

            expect(reply.statusCode).toBe(422)
            expect(reply.body.code).toBe("KNOWLEDGE_RETRIEVAL_EMPTY_QUERY")
        })

        it("rejette un seuil et une stratégie invalides avec 422", async () => {
            const app = createApp()
            const threshold = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                threshold: 1.5,
            })
            const strategy = await request(app, "POST", "/api/knowledge/search", {
                query: "vacation",
                strategy: "semantic",
            })

            expect(threshold.statusCode).toBe(422)
            expect(threshold.body.code).toBe("KNOWLEDGE_RETRIEVAL_INVALID")
            expect(strategy.statusCode).toBe(422)
            expect(strategy.body.code).toBe("KNOWLEDGE_RETRIEVAL_INVALID")
        })
    })

    describe("documents et tenant", () => {
        it("lit un document ingéré par son identifiant", async () => {
            const app = createApp()
            const search = await request(app, "POST", "/api/knowledge/search", {query: "vacation"})
            const documentId = search.body.results[0].documentId

            const reply = await request(app, "GET", `/api/knowledge/documents/${documentId}`)

            expect(reply.statusCode).toBe(200)
            expect(reply.body.title).toBe("Vacation policy")
            expect(reply.body.externalId).toBe("handbook/vacation")
            expect(reply.body.status).toBe("indexed")
            expect(reply.body.classification).toBe("internal")
            expect(reply.body.chunkCount).toBeGreaterThan(0)
            expect(reply.body.sourceId).toBeString()
            expect(reply.body.content).toContain("25 days of paid vacation")
        })

        it("renvoie 404 pour un document inconnu", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/knowledge/documents/does-not-exist")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.code).toBe("KNOWLEDGE_DOCUMENT_NOT_FOUND")
        })

        it("échoue en mode fermé quand le tenant ne correspond pas (403)", async () => {
            const app = createApp()
            const search = await request(app, "POST", "/api/knowledge/search", {query: "vacation"})
            const documentId = search.body.results[0].documentId

            const reply = await request(app, "GET", `/api/knowledge/documents/${documentId}?tenantId=other`)

            expect(reply.statusCode).toBe(403)
            expect(reply.body.code).toBe("KNOWLEDGE_PERMISSION_DENIED")
        })
    })

    describe("inventaire", () => {
        it("liste les collections et leurs documents", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/knowledge/collections")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(1)
            expect(reply.body.collections[0].name).toBeString()
            expect(reply.body.collections[0].documents).toBe(2)
        })

        it("liste la source connectée et son nombre de documents", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/knowledge/sources")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(1)
            expect(reply.body.sources[0].name).toBe("handbook")
            expect(reply.body.sources[0].kind).toBe("memory")
            expect(reply.body.sources[0].documentCount).toBe(2)
        })

        it("expose un rapport de fraîcheur sans document périmé", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/knowledge/freshness")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.ttlDays).toBe(30)
            expect(reply.body.staleDocuments).toBe(0)
            expect(reply.body.dueSources).toBe(0)
            expect(reply.body.command).toBe("raiton knowledge reindex")
            expect(new Date(reply.body.checkedAt).toISOString()).toBe(reply.body.checkedAt)
            expect(reply.body.sources).toHaveLength(1)
            expect(reply.body.sources[0]).toMatchObject({
                name: "handbook",
                due: false,
                staleDocuments: 0,
            })
        })

        it("expose la santé du kernel knowledge", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/knowledge/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toContain("retrieval")
            expect(reply.body.capabilities).toContain("freshness")
        })
    })
})

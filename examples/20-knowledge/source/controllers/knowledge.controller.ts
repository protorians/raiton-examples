import {Body, Controllable, Get, HttpException, HttpStatus, Param, Post, Query} from "raiton/framework"
import {KnowledgeRuntime, type ClassificationLevel, type KnowledgeError} from "@raiton/knowledge"
import {ensureCorpus} from "../knowledge/corpus.ts"

interface SearchBody {
    query?: string
    topK?: number
    threshold?: number
    strategy?: "hybrid" | "vector" | "lexical"
    classification?: string
}

const STRATEGIES = ["hybrid", "vector", "lexical"]
const CLASSIFICATIONS: ClassificationLevel[] = ["public", "internal", "confidential", "restricted"]

/**
 * Module errors carry a stable `code` and an HTTP `status`. Raiton only reads
 * `statusCode`, so map them explicitly and keep the machine-readable code.
 */
function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as KnowledgeError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

@Controllable("/knowledge")
export class KnowledgeController {
    /**
     * `topK` and `threshold` are bounded by the module configuration. Rejecting
     * them here keeps invalid paging out of the retrieval layer and avoids a
     * silent clamp that would surprise the caller.
     *
     * `classification` devient un filtre serveur : seuls les documents dont
     * l'ACL porte ce niveau sont scorés. Une valeur inconnue est un `422`
     * plutôt qu'un filtre silencieusement ignoré.
     */
    @Post("/search")
    async search(@Body() body: SearchBody) {
        const kernel = KnowledgeRuntime.require()
        await ensureCorpus(kernel)

        if (body.topK !== undefined && (!Number.isInteger(body.topK) || body.topK < 1 || body.topK > 10)) {
            throw new HttpException(
                "topK doit être un entier entre 1 et 10.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "KNOWLEDGE_RETRIEVAL_INVALID",
            )
        }
        if (body.threshold !== undefined && (!Number.isFinite(body.threshold) || body.threshold < 0 || body.threshold > 1)) {
            throw new HttpException(
                "threshold doit être compris entre 0 et 1.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "KNOWLEDGE_RETRIEVAL_INVALID",
            )
        }
        if (body.strategy !== undefined && !STRATEGIES.includes(body.strategy)) {
            throw new HttpException(
                "Stratégie de retrieval inconnue.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "KNOWLEDGE_RETRIEVAL_INVALID",
            )
        }
        if (body.query !== undefined && !body.query.trim()) {
            throw new HttpException(
                "La requête de retrieval est vide.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "KNOWLEDGE_RETRIEVAL_EMPTY_QUERY",
            )
        }
        if (body.classification !== undefined && !CLASSIFICATIONS.includes(body.classification as ClassificationLevel)) {
            throw new HttpException(
                "Niveau de classification inconnu.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "KNOWLEDGE_RETRIEVAL_INVALID",
            )
        }

        try {
            const answer = await kernel.search({
                query: body.query ?? "How many paid vacation days do employees receive?",
                tenantId: "demo",
                principal: {principalId: "ada", tenantId: "demo"},
                threshold: body.threshold ?? 0,
                topK: body.topK ?? 3,
                strategy: body.strategy,
                filters: body.classification
                    ? {classification: body.classification as ClassificationLevel}
                    : undefined,
            })

            return {
                query: answer.query,
                strategy: answer.strategy,
                fallback: answer.fallback ?? null,
                topK: answer.topK,
                threshold: answer.threshold,
                rerank: answer.rerank,
                tookMs: answer.tookMs,
                results: answer.results.map(result => ({
                    documentId: result.documentId,
                    title: result.documentTitle,
                    content: result.content,
                    score: Number(result.score.toFixed(4)),
                    vectorScore: Number(result.vectorScore.toFixed(4)),
                    lexicalScore: Number(result.lexicalScore.toFixed(4)),
                    documentVersion: result.documentVersion,
                })),
                citations: answer.citations.map(citation => ({
                    sourceName: citation.sourceName,
                    documentTitle: citation.documentTitle,
                    uri: citation.uri ?? null,
                    snippet: citation.snippet,
                })),
                permissions: answer.permissions,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Reads one ingested document. The tenant and the principal are both passed
     * so an id from another tenant fails closed as a permission error instead of
     * leaking the existence of the record.
     *
     * `?tenantId=` defaults to `demo`; asking for another tenant is a `403
     * KNOWLEDGE_PERMISSION_DENIED`.
     */
    @Get("/documents/:id")
    async document(@Param("id") id: string, @Query("tenantId") tenantId?: string) {
        const kernel = KnowledgeRuntime.require()
        await ensureCorpus(kernel)

        const tenant = tenantId?.trim() || "demo"

        try {
            const document = await kernel.getDocument(id, {
                tenantId: tenant,
                principal: {principalId: "ada", tenantId: tenant},
            })

            return {
                id: document.id,
                externalId: document.externalId,
                title: document.title,
                version: document.version,
                status: document.status,
                classification: document.classification,
                chunkCount: document.chunkCount,
                sourceId: document.sourceId,
                collectionId: document.collectionId,
                content: document.content,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/collections")
    async collections() {
        const kernel = KnowledgeRuntime.require()
        await ensureCorpus(kernel)

        const collections = await kernel.listCollections({
            tenantId: "demo",
            principal: {principalId: "ada", tenantId: "demo"},
        })

        return {
            count: collections.length,
            collections: await Promise.all(collections.map(async collection => {
                const documents = await kernel.retrieval.listDocuments({
                    tenantId: "demo",
                    collectionId: collection.id,
                    principal: {principalId: "ada", tenantId: "demo"},
                })
                return {
                    id: collection.id,
                    name: collection.name,
                    embeddingModel: collection.embeddingModel,
                    embeddingVersion: collection.embeddingVersion,
                    strategy: collection.strategy,
                    chunkSize: collection.chunkSize,
                    documents: documents.length,
                }
            })),
        }
    }

    @Get("/sources")
    async sources() {
        const kernel = KnowledgeRuntime.require()
        await ensureCorpus(kernel)

        const sources = await kernel.connectors.listSources({tenantId: "demo"})
        return {
            count: sources.length,
            sources: sources.map(source => ({
                id: source.id,
                name: source.name,
                kind: source.kind,
                status: source.status,
                collectionId: source.collectionId,
                documentCount: source.documentCount,
            })),
        }
    }

    /**
     * Rapport de fraîcheur par source : âge de la dernière synchronisation,
     * documents périmés et commande de réindexation. Une source synchronisée à
     * l'instant n'est ni périmée (`due: false`) ni en dérive (`staleDocuments:
     * 0`) ; le TTL par défaut est de 30 jours.
     */
    @Get("/freshness")
    async freshness() {
        const kernel = KnowledgeRuntime.require()
        await ensureCorpus(kernel)

        const report = await kernel.freshness.due("demo")

        return {
            checkedAt: report.checkedAt,
            ttlDays: report.ttlDays,
            staleDocuments: report.staleDocuments,
            dueSources: report.dueSources,
            command: report.command,
            sources: report.sources.map(source => ({
                name: source.name,
                due: source.due,
                lagHours: source.lagHours,
                staleDocuments: source.staleDocuments,
                lastSyncedAt: source.lastSyncedAt ?? null,
                command: source.command,
            })),
        }
    }

    @Get("/health")
    async health() {
        return KnowledgeRuntime.require().health()
    }
}

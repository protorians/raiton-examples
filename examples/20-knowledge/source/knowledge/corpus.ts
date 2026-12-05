import {MemoryConnector, type ConnectorDocument, type KnowledgeKernel} from "@raiton/knowledge"

const ingested = new WeakMap<KnowledgeKernel, Promise<void>>()

/**
 * Deux documents de sensibilité différente. La `classification` est portée par
 * l'ACL du connecteur : elle est recopiée sur le document ingéré puis utilisée
 * comme filtre de retrieval (`filters.classification`).
 */
const DOCUMENTS: ConnectorDocument[] = [
    {
        externalId: "handbook/vacation",
        title: "Vacation policy",
        uri: "https://example.com/handbook/vacation",
        content: [
            "Employees receive 25 days of paid vacation each year.",
            "Requests must be approved by a manager before the leave starts.",
        ].join(" "),
        acl: {visibility: "tenant", classification: "internal"},
    },
    {
        externalId: "handbook/security",
        title: "Security policy",
        uri: "https://example.com/handbook/security",
        content: [
            "Enable multi-factor authentication on every account.",
            "Report a lost device to the security team within one hour.",
        ].join(" "),
        acl: {visibility: "tenant", classification: "confidential"},
    },
]

/**
 * Connects an in-memory source and ingests it once per kernel. The promise is
 * cached, not just a boolean, so concurrent requests wait for the same
 * ingestion instead of racing a second one. A real project would swap
 * MemoryConnector for a file, URL or object-storage connector.
 */
export function ensureCorpus(kernel: KnowledgeKernel): Promise<void> {
    const existing = ingested.get(kernel)
    if (existing) return existing

    const job = (async () => {
        kernel.connectors.register(new MemoryConnector(DOCUMENTS))
        const source = await kernel.connectors.connectSource({
            name: "handbook",
            kind: "memory",
            tenantId: "demo",
        })
        await kernel.ingest({sourceId: source.id, tenantId: "demo"})
    })()

    ingested.set(kernel, job)
    return job
}

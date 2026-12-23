import {
    ALL_STUDIO_SCOPES,
    CONTRACT_VERSION,
    HubRegistryService,
    loadStudioConfig,
    MemoryAgentAdapter,
    MemoryDebugAdapter,
    MemoryInspectorAdapter,
    MemoryMetricsAdapter,
    MemoryResourceRepository,
    MemoryStudioStore,
    resolveStudioConfig,
    STUDIO_SCOPES,
    StudioKernel,
    TokenMapAuthAdapter,
} from "@raiton/studio"
import type {
    ResourceRecordRepository,
    SeedPackDefinition,
    StudioConfig,
    StudioConfigInput,
    StudioKernelOptions,
} from "@raiton/studio"

import {RaitonConfig} from "raiton/core"

import {
    demoAdminActions,
    demoInspectionSessions,
    demoPlaygroundRuns,
    demoQueryAudits,
    demoResourceRecords,
    demoResources,
    demoSavedViews,
} from "./fixtures/catalog.ts"
import {
    demoAgentRuns,
    demoDatabaseRows,
    demoDatabaseTables,
    demoDebugLogs,
    demoEvents,
    demoHubFetch,
    demoJobs,
    demoManifest,
    demoMetrics,
    demoPipelines,
    demoRequestTraces,
    demoStorageStats,
} from "./fixtures/runtime.ts"
import {DemoProjectDatabase} from "./demo-database.ts"

export interface StudioWorkspaceOptions {
    /** Project root that resolves assets, the hub registry and the architecture scan. */
    workdir?: string
    /** Explicit configuration; otherwise the Raiton project block or the Studio file is used. */
    config?: StudioConfigInput
    /** Environment name used by seeds and database writes. */
    environment?: string
    /** Deterministic clock for tests. */
    now?: () => number
}

const DEMO_TOKENS = {
    admin: process.env.STUDIO_DEMO_TOKEN ?? "studio-demo-token",
    acme: process.env.STUDIO_ACME_TOKEN ?? "studio-acme-token",
    globex: process.env.STUDIO_GLOBEX_TOKEN ?? "studio-globex-token",
} as const

/**
 * The example enables every capability and preloads data for each of them:
 * CRUD resources, saved views, playground history, queues/jobs/events, agent
 * runs, pipelines, debug traces, metrics, project database, seeds and hub.
 */
export async function createStudioWorkspace(options: StudioWorkspaceOptions = {}): Promise<StudioKernel> {
    const workdir = options.workdir ?? process.cwd()
    const now = options.now ?? (() => Date.now())
    const nowMs = now()
    const environment = options.environment ?? process.env.NODE_ENV ?? "development"
    const config = workspaceConfig(workdir, options.config)

    const registrations = demoResources()
    const recordSets = demoResourceRecords(nowMs)
    const resourceRecords = new MemoryResourceRepository()
    for (const registration of registrations) {
        for (const record of recordSets[registration.resource.id] ?? []) {
            if (typeof record.id !== "string") continue
            await resourceRecords.put(registration.resource.id, record as {id: string})
        }
    }

    const store = new MemoryStudioStore()
    for (const view of demoSavedViews(nowMs)) await store.savedViews.put(view)
    for (const run of demoPlaygroundRuns(nowMs)) await store.playgroundRuns.put(run)
    for (const session of demoInspectionSessions(nowMs)) await store.inspectionSessions.put(session)
    for (const action of demoAdminActions(nowMs)) await store.adminActions.put(action)
    for (const audit of demoQueryAudits(nowMs)) await store.queryAudits.put(audit)

    const inspectors = new MemoryInspectorAdapter(
        {jobs: demoJobs(nowMs), events: demoEvents(nowMs)},
        now,
    )
    const agents = new MemoryAgentAdapter(demoAgentRuns(nowMs), now)
    const debug = new MemoryDebugAdapter(demoRequestTraces(nowMs), now)
    for (const line of demoDebugLogs(nowMs)) debug.addLog(line)
    const metrics = new MemoryMetricsAdapter(demoMetrics(nowMs), now)
    const database = new DemoProjectDatabase(demoDatabaseTables(), demoDatabaseRows(nowMs), now)
    const pipelines = demoPipelines()

    const kernelOptions: StudioKernelOptions = {
        workdir,
        environment,
        now,
        frameworkVersion: "6.23.2-beta.51",
        auth: TokenMapAuthAdapter.fromEntries([
            [DEMO_TOKENS.admin, {actorId: "ada", tenantId: null, scopes: ALL_STUDIO_SCOPES, displayName: "Ada (demo admin)"}],
            [
                DEMO_TOKENS.acme,
                {
                    actorId: "grace",
                    tenantId: "acme",
                    scopes: [
                        STUDIO_SCOPES.read,
                        STUDIO_SCOPES.query,
                        STUDIO_SCOPES.inspect,
                        STUDIO_SCOPES.playground,
                        STUDIO_SCOPES.replay,
                        STUDIO_SCOPES.seed,
                        STUDIO_SCOPES.dbRead,
                    ],
                    displayName: "Grace (Acme operator)",
                },
            ],
            [
                DEMO_TOKENS.globex,
                {
                    actorId: "linus",
                    tenantId: "globex",
                    scopes: [STUDIO_SCOPES.read, STUDIO_SCOPES.query, STUDIO_SCOPES.inspect],
                    displayName: "Linus (Globex reader)",
                },
            ],
        ]),
        store,
        resourceRecords,
        inspectors,
        agents,
        debug,
        metrics,
        storage: {stats: demoStorageStats},
        database,
        resources: registrations,
        seeds: demoSeeds(resourceRecords, nowMs),
        pipelines,
        manifest: demoManifest(pipelines),
        hubRegistry: new HubRegistryService(workdir),
        hubHealth: {fetch: demoHubFetch(), timeoutMs: 1_000, cacheTtlMs: 5_000, now},
        allowedWriteEnvironments: ["development", "test"],
        observabilityEnabled: true,
        architectureManifest: () => demoManifest(pipelines),
        migrations: [
            {id: "2026_01_orders_index", name: "Add orders status index", pending: false, sql: "CREATE INDEX ..."},
            {id: "2026_02_invoices_due", name: "Add invoice due date", pending: false, sql: "ALTER TABLE ..."},
            {
                id: "2026_03_tickets_priority",
                name: "Backfill ticket priority",
                pending: false,
                sql: "UPDATE tickets SET priority = 'normal' WHERE priority IS NULL",
            },
        ],
        adapter: {
            name: "prisma",
            version: "6.2.1",
            operations: ["detect", "tables", "rows", "query", "explain", "export"],
            required: ["detect", "tables", "rows", "query"],
        },
        providers: [
            {name: "postgres", available: true, env: "DATABASE_URL", required: true},
            {name: "redis", available: true, env: "REDIS_URL", required: true},
            {name: "smtp", available: true, env: "SMTP_URL", required: false},
        ],
        quotas: [
            {dimension: "studio_requests", used: 1_840, limit: 25_000},
            {dimension: "database_queries", used: 420, limit: 5_000},
            {dimension: "seed_runs", used: 6, limit: 50},
        ],
        contractVersion: CONTRACT_VERSION,
        expectedContractVersion: CONTRACT_VERSION,
    }

    return new StudioKernel(config, kernelOptions)
}

export function workspaceConfig(workdir: string, input?: StudioConfigInput): StudioConfig {
    if (input) return resolveStudioConfig(input)
    try {
        const project = RaitonConfig.toObject() as Record<string, any>
        const studio = project?.studio ?? project?.studioModule
        if (studio && typeof studio === "object" && !Array.isArray(studio)) {
            return resolveStudioConfig(studio as StudioConfigInput)
        }
    } catch {
        // The standalone server may run before RaitonConfig is synced.
    }
    return loadStudioConfig(workdir)
}

export function studioDemoTokens() {
    return {...DEMO_TOKENS}
}

function demoSeeds(
    resourceRecords: ResourceRecordRepository,
    now: number,
): SeedPackDefinition[] {
    const finishedAt = new Date(now - 3_600_000).toISOString()
    const startedAt = new Date(now - 3_660_000).toISOString()

    return [
        {
            pack: {
                id: "commerce-demo",
                version: "2026.1.0",
                environments: ["development", "test"],
                requires: ["commerce.orders", "commerce.customers", "commerce.products"],
                checksum: "sha256-commerce-demo-2026.1.0",
                lastRun: null,
            },
            apply: async ({dryRun}) => {
                if (dryRun) return {inserted: 0}
                const createdAt = new Date(now).toISOString()
                await resourceRecords.put("commerce.orders", {
                    id: "seed_order_0001",
                    tenantId: "acme",
                    reference: "SEED-2026-0001",
                    customerId: "seed_customer_0001",
                    status: "paid",
                    total: 349.9,
                    currency: "EUR",
                    channel: "web",
                    items: 3,
                    tags: ["seed", "commerce"],
                    createdAt,
                    updatedAt: createdAt,
                })
                await resourceRecords.put("commerce.orders", {
                    id: "seed_order_0002",
                    tenantId: "globex",
                    reference: "SEED-2026-0002",
                    customerId: "seed_customer_0002",
                    status: "pending",
                    total: 89.5,
                    currency: "USD",
                    channel: "partner",
                    items: 1,
                    tags: ["seed", "commerce"],
                    createdAt,
                    updatedAt: createdAt,
                })
                await resourceRecords.put("commerce.customers", {
                    id: "seed_customer_0001",
                    tenantId: "acme",
                    email: "seed.customer.1@example.test",
                    fullName: "Seed Customer One",
                    company: "Seed Company",
                    country: "FR",
                    plan: "growth",
                    riskScore: 12,
                    status: "active",
                    tags: ["seed"],
                    createdAt,
                })
                await resourceRecords.put("commerce.products", {
                    id: "seed_product_0001",
                    tenantId: "acme",
                    sku: "SEED-SKU-0001",
                    name: "Seed product",
                    category: "software",
                    price: 49,
                    stock: 25,
                    active: true,
                    createdAt,
                })
                return {inserted: 4}
            },
        },
        {
            pack: {
                id: "support-demo",
                version: "2026.1.0",
                environments: ["development", "test"],
                requires: ["support.tickets"],
                checksum: "sha256-support-demo-2026.1.0",
                lastRun: null,
            },
            apply: async ({dryRun}) => {
                if (dryRun) return {inserted: 0}
                const createdAt = new Date(now).toISOString()
                for (let index = 1; index <= 3; index += 1) {
                    await resourceRecords.put("support.tickets", {
                        id: `seed_ticket_${index}`,
                        tenantId: index % 2 === 0 ? "globex" : "acme",
                        subject: `Seed support request ${index}`,
                        priority: index === 1 ? "urgent" : "normal",
                        status: "open",
                        assignee: "ada",
                        customerId: `cus_${String(index).padStart(4, "0")}`,
                        messages: index,
                        tags: ["seed", "support"],
                        createdAt,
                    })
                }
                return {inserted: 3}
            },
        },
        {
            pack: {
                id: "analytics-demo",
                version: "2026.1.0",
                environments: ["development"],
                requires: ["observability.audit_logs"],
                checksum: "sha256-analytics-demo-2026.1.0",
                lastRun: {
                    id: "seed-run-analytics-demo",
                    packId: "analytics-demo",
                    actorId: "ada",
                    startedAt,
                    finishedAt,
                    status: "success",
                    inserted: 5,
                },
            },
            apply: async ({dryRun}) => {
                if (dryRun) return {inserted: 0}
                const createdAt = new Date(now).toISOString()
                for (let index = 1; index <= 5; index += 1) {
                    await resourceRecords.put("observability.audit_logs", {
                        id: `seed_log_${index}`,
                        tenantId: index % 2 === 0 ? "globex" : "acme",
                        actorId: "seed",
                        action: "seed.analytics",
                        target: "observability.audit_logs",
                        decision: "allow",
                        createdAt,
                    })
                }
                return {inserted: 5}
            },
        },
        {
            pack: {
                id: "production-baseline",
                version: "2026.1.0",
                environments: ["production"],
                requires: ["commerce.orders"],
                checksum: "sha256-production-baseline-2026.1.0",
                lastRun: null,
            },
            apply: async ({dryRun}) => ({inserted: dryRun ? 0 : 1}),
        },
    ]
}

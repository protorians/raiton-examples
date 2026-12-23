import type {
    AgentRun,
    DatabaseTable,
    EventRecord,
    JobRecord,
    MetricsWindow,
    PipelineStep,
    ProjectRegistryEntry,
    RequestTrace,
    RoutePipeline,
} from "@raiton/studio"

import type {DemoRow} from "./catalog.ts"

/**
 * Runtime fixtures: queues, events, agent runs, request traces, metrics,
 * pipelines, a project database and a multi-project hub registry.
 */

const pad = (value: number, width = 4) => String(value).padStart(width, "0")
const iso = (base: number, offsetMs: number) => new Date(base + offsetMs).toISOString()

function step(
    name: string,
    kind: PipelineStep["kind"],
    durationMs: number,
    extra: Partial<PipelineStep> = {},
): PipelineStep {
    return {name, kind, durationMs, ...extra}
}

export function demoJobs(now: number = Date.now()): JobRecord[] {
    const queues = ["orders", "emails", "payments", "webhooks", "search-index", "reports"] as const
    const names: Record<(typeof queues)[number], string[]> = {
        orders: ["order.confirm", "order.fulfil", "order.refund", "order.export"],
        emails: ["email.receipt", "email.shipping", "email.winback", "email.digest"],
        payments: ["payment.capture", "payment.refund", "payment.reconcile"],
        webhooks: ["webhook.deliver", "webhook.retry", "webhook.verify"],
        "search-index": ["index.rebuild", "index.upsert", "index.prune"],
        reports: ["report.daily", "report.weekly", "report.monthly"],
    }
    const statuses: JobRecord["status"][] = ["waiting", "active", "completed", "completed", "failed", "dead-lettered"]
    const jobs: JobRecord[] = []

    for (let index = 0; index < 42; index += 1) {
        const queue = queues[index % queues.length]
        const candidates = names[queue]
        const status = statuses[index % statuses.length]
        const createdAt = iso(now, -(index * 11 + 1) * 60_000)
        jobs.push({
            id: `job-${pad(index + 1)}`,
            queue,
            name: candidates[index % candidates.length],
            status,
            attempts: status === "completed" ? 1 : status === "dead-lettered" ? 5 : index % 4,
            maxAttempts: 5,
            payload: {
                idempotencyKey: `idem-${pad(index + 1)}`,
                tenantId: ["acme", "globex", "initech"][index % 3],
                reference: `RA-2026-${pad(index + 1)}`,
                amount: 120 + ((index * 37) % 900),
            },
            error:
                status === "failed" || status === "dead-lettered"
                    ? index % 2 === 0
                        ? "UPSTREAM_TIMEOUT"
                        : "PROVIDER_REJECTED"
                    : undefined,
            idempotencyKey: `idem-${pad(index + 1)}`,
            createdAt,
            updatedAt: iso(now, -(index * 10) * 60_000),
        })
    }

    return jobs
}

export function demoEvents(now: number = Date.now()): EventRecord[] {
    const names = [
        "order.created",
        "order.paid",
        "order.shipped",
        "order.refunded",
        "customer.created",
        "customer.upgraded",
        "invoice.issued",
        "invoice.paid",
        "ticket.opened",
        "ticket.escalated",
        "user.invited",
        "user.suspended",
        "payment.captured",
        "payment.failed",
        "webhook.delivered",
        "webhook.failed",
        "search.reindexed",
    ]
    const events: EventRecord[] = []

    for (let index = 0; index < 32; index += 1) {
        const outboxStatus = (["pending", "published", "failed"] as const)[index % 3]
        events.push({
            id: `event-${pad(index + 1)}`,
            name: names[index % names.length],
            payload: {
                id: `order_${pad((index % 72) + 1)}`,
                tenantId: ["acme", "globex", "initech"][index % 3],
                amount: 90 + ((index * 19) % 700),
                source: ["api", "worker", "studio"][index % 3],
            },
            tenantId: ["acme", "globex", "initech"][index % 3],
            actorId: ["ada", "grace", "linus"][index % 3],
            consumers: index % 4 === 0 ? ["billing-subscriber", "analytics-projector"] : ["analytics-projector"],
            outboxStatus: index % 5 === 0 ? undefined : outboxStatus,
            createdAt: iso(now, -(index * 13 + 1) * 60_000),
        })
    }

    return events
}

export function demoAgentRuns(now: number = Date.now()): AgentRun[] {
    const statuses: AgentRun["status"][] = ["completed", "completed", "failed", "awaiting-approval", "running"]
    const runs: AgentRun[] = []

    for (let index = 0; index < 10; index += 1) {
        const status = statuses[index % statuses.length]
        const startedAt = iso(now, -(index * 7 + 1) * 300_000)
        runs.push({
            id: `agent-run-${pad(index + 1)}`,
            agentId: ["support-triage", "order-assistant", "billing-auditor"][index % 3],
            status,
            input: {
                request: [
                    "Summarise the latest urgent tickets",
                    "Find orders that should be refunded",
                    "Reconcile overdue invoices",
                ][index % 3],
                tenantId: ["acme", "globex", "initech"][index % 3],
            },
            output:
                status === "running"
                    ? undefined
                    : status === "failed"
                      ? {error: "AGENT_TOOL_FAILED", message: "The tool returned an invalid payload."}
                      : {summary: `Agent run ${index + 1} completed with ${index + 2} tool calls.`},
            tools: [
                {name: "studio.query", calls: 2, durationMs: 11 + index},
                {name: "studio.inspect", calls: 1, durationMs: 8 + index},
                ...(index % 2 === 0 ? [{name: "studio.observe", calls: 1, durationMs: 5 + index}] : []),
            ],
            timeline: [
                {name: "plan", kind: "agent", startMs: 0, durationMs: 24, status: "ok"},
                {name: "studio.query", kind: "tool", startMs: 24, durationMs: 11 + index, status: "ok"},
                {name: "studio.inspect", kind: "tool", startMs: 35 + index, durationMs: 8 + index, status: "ok"},
                {
                    name: "respond",
                    kind: "agent",
                    startMs: 43 + index * 2,
                    durationMs: 18,
                    status: status === "failed" ? "error" : "ok",
                },
            ],
            cost: Math.round((0.0012 + index * 0.0004) * 10_000) / 10_000,
            approvals:
                status === "awaiting-approval"
                    ? [{requestedAt: startedAt, reason: "Write action requires human approval."}]
                    : status === "completed"
                      ? [{actorId: "ada", approved: true, decidedAt: iso(now, -(index * 6) * 300_000)}]
                      : [],
            startedAt,
            finishedAt: status === "running" ? undefined : iso(now, -(index * 6) * 300_000),
        })
    }

    return runs
}

export function demoRequestTraces(now: number = Date.now()): RequestTrace[] {
    const definitions: Array<{
        route: string
        method: string
        status: number
        errorCode?: string
        rootCause?: string
        requestBody?: unknown
        responseBody?: unknown
    }> = [
        {route: "GET /api/orders", method: "GET", status: 200, responseBody: {items: 12}},
        {route: "GET /api/orders/:id", method: "GET", status: 200, responseBody: {id: "order_0001"}},
        {route: "POST /api/orders", method: "POST", status: 201, requestBody: {customerId: "cus_0001"}, responseBody: {id: "order_0073"}},
        {route: "PATCH /api/orders/:id", method: "PATCH", status: 200, requestBody: {status: "paid"}, responseBody: {id: "order_0001"}},
        {route: "DELETE /api/orders/:id", method: "DELETE", status: 204},
        {
            route: "POST /api/orders",
            method: "POST",
            status: 422,
            errorCode: "VALIDATION_ERROR",
            rootCause: "total is required",
            requestBody: {currency: "EUR"},
            responseBody: {error: true, code: "VALIDATION_ERROR", fields: ["total"]},
        },
        {route: "GET /api/studio/api/resources/commerce/orders/items", method: "GET", status: 200},
        {
            route: "GET /api/studio/api/resources/commerce/orders/items/:id",
            method: "GET",
            status: 404,
            errorCode: "STUDIO_NOT_FOUND",
            rootCause: "Order order_9999 does not exist or belongs to another tenant.",
        },
        {route: "POST /api/studio/api/playground/run", method: "POST", status: 200, requestBody: {kind: "query"}},
        {
            route: "POST /api/studio/api/database/query",
            method: "POST",
            status: 403,
            errorCode: "STUDIO_DATABASE_READ_ONLY",
            rootCause: "Writes require studio:db:write and an explicit confirmation.",
            requestBody: {sql: "UPDATE orders SET status = 'paid' WHERE id = 'order_0001'"},
        },
        {route: "GET /api/studio/api/database/schema", method: "GET", status: 200},
        {route: "GET /api/studio/api/inspectors/queues", method: "GET", status: 200},
        {route: "POST /api/studio/api/inspectors/jobs/:id/replay", method: "POST", status: 200},
        {route: "GET /api/studio/api/agents/runs", method: "GET", status: 200},
        {route: "POST /api/studio/api/agents/runs/:id/approve", method: "POST", status: 200},
        {route: "GET /api/studio/api/observability/summary", method: "GET", status: 200},
        {route: "GET /api/studio/api/architecture/summary", method: "GET", status: 200},
        {route: "GET /api/studio/api/hub/summary", method: "GET", status: 200},
        {route: "POST /api/studio/api/seeds/:id/apply", method: "POST", status: 200},
        {route: "GET /api/studio/api/mcp/tools", method: "GET", status: 200},
        {
            route: "POST /api/studio/api/mcp/call",
            method: "POST",
            status: 500,
            errorCode: "INTERNAL_SERVER_ERROR",
            rootCause: "Unexpected tool error",
            requestBody: {name: "studio.unknown"},
        },
        {route: "GET /health", method: "GET", status: 200, responseBody: {status: "ok"}},
    ]

    return definitions.map((definition, index) => {
        const failed = definition.status >= 400
        const durationMs = 3 + ((index * 11) % 120)
        return {
            requestId: `trace-${pad(index + 1, 5)}`,
            route: definition.route,
            method: definition.method,
            status: definition.status,
            durationMs,
            actorId: ["ada", "grace", "linus"][index % 3],
            tenantId: index % 3 === 0 ? null : ["acme", "globex", "initech"][index % 3],
            correlationId: `corr-${pad(index + 1)}`,
            timestamp: iso(now, -(index * 9 + 1) * 60_000),
            requestBody: definition.requestBody,
            responseBody: definition.responseBody,
            timeline: [
                {name: "router", kind: "middleware", startMs: 0, durationMs: 1, status: "ok"},
                {name: "body-parser", kind: "middleware", startMs: 1, durationMs: 2, status: "ok"},
                {name: "guard", kind: "guard", startMs: 3, durationMs: 1, status: "ok"},
                {name: "validation", kind: "validation", startMs: 4, durationMs: 2, status: failed ? "error" : "ok"},
                {
                    name: definition.route.split(" ").at(-1) ?? "handler",
                    kind: "handler",
                    startMs: 6,
                    durationMs: durationMs - 6,
                    status: failed ? "error" : "ok",
                },
            ],
            rootCause: definition.rootCause,
            expected: failed ? {ok: true} : undefined,
            received: failed ? definition.responseBody : undefined,
            actions: failed ? ["Inspect the failing step", "Replay after fixing the payload"] : ["Replay"],
            replayable: definition.method === "GET",
            redacted: true,
            errorCode: definition.errorCode,
        } satisfies RequestTrace
    })
}

export function demoDebugLogs(now: number = Date.now()): Array<Record<string, unknown>> {
    const levels = ["info", "info", "warn", "error", "debug"] as const
    return Array.from({length: 40}, (_, index) => ({
        timestamp: iso(now, -(index + 1) * 45_000),
        level: levels[index % levels.length],
        message: [
            "Request completed",
            "Studio session resolved",
            "Queue job replayed",
            "Database query denied",
            "Architecture map regenerated",
        ][index % 5],
        context: {
            requestId: `req-log-${pad(index + 1)}`,
            actorId: ["ada", "grace", "linus"][index % 3],
            route: ["/studio/api/resources", "/studio/api/inspectors/queues", "/studio/api/database/query"][index % 3],
        },
        redacted: true,
    }))
}

export function demoMetrics(now: number = Date.now()): MetricsWindow[] {
    const routes = [
        "GET /api/orders",
        "POST /api/orders",
        "GET /api/studio/api/resources/commerce/orders/items",
        "GET /api/studio/api/inspectors/queues",
        "POST /api/studio/api/playground/run",
        "GET /api/studio/api/observability/summary",
        "GET /api/studio/api/database/schema",
        "POST /api/studio/api/mcp/call",
    ]

    return Array.from({length: 30}, (_, index) => {
        const requests = 60 + ((index * 17) % 220)
        const errors = Math.floor(requests * (0.01 + (index % 5) * 0.004))
        return {
            timestamp: iso(now, -(30 - index) * 30_000),
            requestsTotal: requests * (index + 1),
            requestsPerSecond: Math.round((requests / 30) * 100) / 100,
            latencyP50: 18 + ((index * 3) % 25),
            latencyP95: 64 + ((index * 7) % 90),
            latencyP99: 120 + ((index * 11) % 180),
            errorRate: Math.round((errors / requests) * 10_000) / 10_000,
            saturation: Math.round((0.24 + (index % 9) * 0.06) * 100) / 100,
            routes: routes.map((route, routeIndex) => {
                const routeRequests = 4 + ((index + routeIndex * 3) % 40)
                return {
                    route,
                    requests: routeRequests,
                    errors: (index + routeIndex) % 9 === 0 ? 1 : 0,
                    p50: 8 + ((index + routeIndex) % 20),
                    p95: 30 + ((index * 2 + routeIndex) % 70),
                    p99: 80 + ((index * 3 + routeIndex) % 120),
                }
            }),
        } satisfies MetricsWindow
    })
}

export function demoPipelines(): RoutePipeline[] {
    return [
        {
            routeId: "GET /api/orders",
            controller: "OrdersController",
            handler: "list",
            source: "source/commerce/orders.controller.ts",
            inputSchema: {
                type: "object",
                properties: {limit: {type: "integer"}, offset: {type: "integer"}, status: {type: "string"}},
            },
            outputSchema: {type: "object", required: ["items", "total"], properties: {items: {type: "array"}, total: {type: "integer"}}},
            middleware: [
                step("security", "middleware", 1, {source: "raiton/framework"}),
                step("body-parser", "middleware", 2, {source: "raiton/framework"}),
                step("request-id", "middleware", 1, {source: "source/commerce/orders.middleware.ts"}),
            ],
            guards: [step("tenant-guard", "guard", 1, {source: "source/commerce/orders.guard.ts"})],
            validation: [step("ListOrdersInput", "validation", 2, {source: "source/commerce/orders.dto.ts"})],
            cache: step("orders-list-cache", "cache", 1),
            events: [],
            jobs: [],
            origin: "scan",
        },
        {
            routeId: "POST /api/orders",
            controller: "OrdersController",
            handler: "create",
            source: "source/commerce/orders.controller.ts",
            inputSchema: {
                type: "object",
                required: ["customerId", "total", "currency"],
                properties: {
                    customerId: {type: "string"},
                    total: {type: "number"},
                    currency: {type: "string"},
                    channel: {type: "string"},
                },
            },
            outputSchema: {type: "object", properties: {id: {type: "string"}, status: {type: "string"}}},
            middleware: [
                step("security", "middleware", 1),
                step("body-parser", "middleware", 2),
                step("rate-limit", "middleware", 1),
            ],
            guards: [step("scope-guard", "guard", 1, {metadata: {scopes: ["orders:write"]}})],
            validation: [step("CreateOrderInput", "validation", 3)],
            events: ["order.created", "invoice.issued"],
            jobs: ["order.confirm", "email.receipt"],
            origin: "scan",
        },
        {
            routeId: "PATCH /api/orders/:id",
            controller: "OrdersController",
            handler: "update",
            source: "source/commerce/orders.controller.ts",
            inputSchema: {type: "object", properties: {status: {type: "string"}}},
            outputSchema: {type: "object", properties: {id: {type: "string"}}},
            middleware: [step("security", "middleware", 1), step("body-parser", "middleware", 2)],
            guards: [step("scope-guard", "guard", 1)],
            validation: [step("UpdateOrderInput", "validation", 2)],
            events: ["order.paid"],
            jobs: ["payment.capture"],
            origin: "scan",
        },
        {
            routeId: "GET /api/studio/api/resources/:module/:resource/items",
            controller: "CrudController",
            handler: "list",
            source: "@raiton/studio",
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1, {metadata: {scopes: ["studio:read"]}})],
            validation: [step("query-params", "validation", 1)],
            events: [],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "POST /api/studio/api/playground/run",
            controller: "PlaygroundController",
            handler: "run",
            source: "@raiton/studio",
            inputSchema: {
                type: "object",
                required: ["kind", "target"],
                properties: {kind: {type: "string"}, target: {type: "string"}, input: {type: "object"}},
            },
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1, {metadata: {scopes: ["studio:playground"]}})],
            validation: [step("playground-input", "validation", 2)],
            events: ["studio.playground.run"],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "GET /api/studio/api/inspectors/queues",
            controller: "InspectorsController",
            handler: "queues",
            source: "@raiton/studio",
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1, {metadata: {scopes: ["studio:inspect"]}})],
            validation: [],
            events: [],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "POST /api/studio/api/database/query",
            controller: "DatabaseController",
            handler: "query",
            source: "@raiton/studio",
            inputSchema: {
                type: "object",
                required: ["sql"],
                properties: {sql: {type: "string"}, confirmation: {type: "boolean"}},
            },
            middleware: [step("security", "middleware", 1)],
            guards: [
                step("studio-scope", "guard", 1, {metadata: {scopes: ["studio:db:read", "studio:db:write"]}}),
                step("sql-guard", "guard", 1),
            ],
            validation: [step("database-write-confirmation", "validation", 1)],
            events: ["studio.database.queried"],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "GET /api/studio/api/architecture/summary",
            controller: "ArchitectureController",
            handler: "summary",
            source: "@raiton/studio",
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1)],
            validation: [],
            events: ["studio.architecture.generated"],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "POST /api/studio/api/seeds/:id/apply",
            controller: "SeedsController",
            handler: "apply",
            source: "@raiton/studio",
            inputSchema: {type: "object", properties: {dryRun: {type: "boolean"}, confirmation: {type: "boolean"}}},
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1, {metadata: {scopes: ["studio:seed"]}})],
            validation: [step("environment-guard", "validation", 2)],
            events: ["studio.seed.applied"],
            jobs: [],
            origin: "package",
        },
        {
            routeId: "GET /api/studio/api/hub/summary",
            controller: "HubController",
            handler: "summary",
            source: "@raiton/studio",
            middleware: [step("security", "middleware", 1)],
            guards: [step("studio-scope", "guard", 1)],
            validation: [],
            events: [],
            jobs: [],
            origin: "package",
        },
    ]
}

const PIPELINE_METHOD = /^([A-Z]+)\s+(.+)$/

export function demoManifest(pipelines: RoutePipeline[] = demoPipelines()) {
    const routes = pipelines.map((pipeline) => {
        const match = PIPELINE_METHOD.exec(pipeline.routeId)
        return {
            id: pipeline.routeId,
            routeId: pipeline.routeId,
            method: match?.[1] ?? "GET",
            path: match?.[2] ?? pipeline.routeId,
            controller: pipeline.controller,
            handler: pipeline.handler,
            origin: pipeline.origin,
            source: pipeline.source,
            inputSchema: pipeline.inputSchema,
            outputSchema: pipeline.outputSchema,
        }
    })

    return {
        framework: {
            name: "raiton",
            version: "6.23.2-beta.51",
            runtime: "bun",
            mode: "development",
        },
        routes,
        plugins: [
            {name: "security", module: "raiton/framework", origin: "manifest", hooks: ["onRequest"]},
            {name: "body-parser-plugin", module: "raiton/framework", origin: "manifest", hooks: ["preParsing"]},
            {name: "openapi-plugin", module: "raiton/framework", origin: "manifest", hooks: []},
            {name: "dev-page-plugin", module: "raiton/framework", origin: "manifest", hooks: []},
            {name: "raiton-studio", module: "@raiton/studio", origin: "package", hooks: ["onStart"]},
            {name: "studio-workspace", module: "examples/31-studio", origin: "bridge", hooks: ["onStart"]},
        ],
        contracts: Object.fromEntries(
            pipelines
                .filter((pipeline) => pipeline.inputSchema !== undefined || pipeline.outputSchema !== undefined)
                .map((pipeline) => [
                    pipeline.routeId,
                    {input: pipeline.inputSchema, output: pipeline.outputSchema},
                ]),
        ),
        injection: {
            Application: [],
            OrdersController: ["OrdersService", "OrdersRepository"],
            OrdersService: ["OrdersRepository", "TenantContext"],
            OrdersRepository: ["DatabaseConnection"],
            StudioRuntime: ["StudioKernel"],
            StudioServices: ["CrudService", "InspectorsService", "PlaygroundService", "DatabaseService"],
            StudioWorkspacePlugin: ["StudioKernel", "StudioFetchHandler"],
            StudioController: ["StudioRuntime"],
            StudioAuditLog: [],
        },
        events: [
            "order.created",
            "order.paid",
            "order.shipped",
            "order.refunded",
            "invoice.issued",
            "invoice.paid",
            "ticket.opened",
            "user.invited",
            "studio.action",
            "studio.crud.created",
            "studio.playground.run",
            "studio.replay",
            "studio.seed.applied",
            "studio.database.queried",
            "studio.database.written",
            "studio.architecture.generated",
        ],
        cqrs: {
            commands: ["CreateOrder", "UpdateOrder", "RefundOrder", "ApplySeed", "ReplayJob"],
            queries: ["ListOrders", "ReadOrder", "ListCustomers", "ListQueues", "DatabaseSchema"],
            handlers: [
                "CreateOrderHandler",
                "UpdateOrderHandler",
                "RefundOrderHandler",
                "ListOrdersHandler",
                "ReadOrderHandler",
            ],
        },
        queues: ["orders", "emails", "payments", "webhooks", "search-index", "reports"],
        hooks: ["onRequest", "preParsing", "preHandler", "onSend", "onResponse", "onError", "onStart"],
    }
}

export function demoDatabaseTables(): DatabaseTable[] {
    return [
        {
            name: "users",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "email", type: "text", nullable: false, unique: true},
                {name: "full_name", type: "text", nullable: false},
                {name: "role", type: "text", nullable: false, enumValues: ["owner", "admin", "operator", "viewer"]},
                {name: "status", type: "text", nullable: false, default: "active"},
                {name: "password_hash", type: "text", nullable: false},
                {name: "api_key", type: "text", nullable: true},
                {name: "created_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [],
            indexes: [
                {name: "users_email_idx", columns: ["email"], unique: true},
                {name: "users_tenant_idx", columns: ["tenant_id"], unique: false},
            ],
            rowCount: 20,
            sizeBytes: 327_680,
            maskedColumns: ["password_hash", "api_key"],
        },
        {
            name: "customers",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "email", type: "text", nullable: false},
                {name: "full_name", type: "text", nullable: false},
                {name: "country", type: "char(2)", nullable: false},
                {name: "plan", type: "text", nullable: false},
                {name: "risk_score", type: "integer", nullable: false, default: 0},
                {name: "created_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [],
            indexes: [{name: "customers_tenant_idx", columns: ["tenant_id", "created_at"], unique: false}],
            rowCount: 36,
            sizeBytes: 245_760,
        },
        {
            name: "orders",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "reference", type: "text", nullable: false, unique: true},
                {name: "customer_id", type: "uuid", nullable: false},
                {name: "status", type: "text", nullable: false},
                {name: "total_cents", type: "integer", nullable: false},
                {name: "currency", type: "char(3)", nullable: false},
                {name: "channel", type: "text", nullable: false},
                {name: "created_at", type: "timestamptz", nullable: false},
                {name: "updated_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [{column: "customer_id", referencesTable: "customers", referencesColumn: "id"}],
            indexes: [
                {name: "orders_status_idx", columns: ["status", "created_at"], unique: false},
                {name: "orders_reference_idx", columns: ["reference"], unique: true},
            ],
            rowCount: 72,
            sizeBytes: 983_040,
        },
        {
            name: "order_items",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "order_id", type: "uuid", nullable: false},
                {name: "product_id", type: "uuid", nullable: false},
                {name: "quantity", type: "integer", nullable: false},
                {name: "unit_price_cents", type: "integer", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [
                {column: "order_id", referencesTable: "orders", referencesColumn: "id"},
                {column: "product_id", referencesTable: "products", referencesColumn: "id"},
            ],
            indexes: [{name: "order_items_order_idx", columns: ["order_id"], unique: false}],
            rowCount: 172,
            sizeBytes: 1_310_720,
        },
        {
            name: "products",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "sku", type: "text", nullable: false, unique: true},
                {name: "name", type: "text", nullable: false},
                {name: "category", type: "text", nullable: false},
                {name: "price_cents", type: "integer", nullable: false},
                {name: "stock", type: "integer", nullable: false, default: 0},
                {name: "active", type: "boolean", nullable: false, default: true},
            ],
            primaryKey: ["id"],
            foreignKeys: [],
            indexes: [{name: "products_sku_idx", columns: ["sku"], unique: true}],
            rowCount: 28,
            sizeBytes: 196_608,
        },
        {
            name: "invoices",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "number", type: "text", nullable: false, unique: true},
                {name: "order_id", type: "uuid", nullable: false},
                {name: "amount_cents", type: "integer", nullable: false},
                {name: "status", type: "text", nullable: false},
                {name: "due_at", type: "date", nullable: false},
                {name: "paid_at", type: "timestamptz", nullable: true},
            ],
            primaryKey: ["id"],
            foreignKeys: [{column: "order_id", referencesTable: "orders", referencesColumn: "id"}],
            indexes: [{name: "invoices_status_idx", columns: ["status", "due_at"], unique: false}],
            rowCount: 48,
            sizeBytes: 524_288,
        },
        {
            name: "payments",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "invoice_id", type: "uuid", nullable: false},
                {name: "provider", type: "text", nullable: false},
                {name: "status", type: "text", nullable: false},
                {name: "amount_cents", type: "integer", nullable: false},
                {name: "card_last4", type: "char(4)", nullable: true},
                {name: "created_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [{column: "invoice_id", referencesTable: "invoices", referencesColumn: "id"}],
            indexes: [{name: "payments_status_idx", columns: ["status"], unique: false}],
            rowCount: 48,
            sizeBytes: 458_752,
            maskedColumns: ["card_last4"],
        },
        {
            name: "audit_logs",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "tenant_id", type: "text", nullable: false},
                {name: "actor_id", type: "text", nullable: false},
                {name: "action", type: "text", nullable: false},
                {name: "target", type: "text", nullable: false},
                {name: "decision", type: "text", nullable: false},
                {name: "created_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [],
            indexes: [{name: "audit_logs_actor_idx", columns: ["actor_id", "created_at"], unique: false}],
            rowCount: 320,
            sizeBytes: 2_621_440,
        },
        {
            name: "events",
            columns: [
                {name: "id", type: "uuid", nullable: false, primaryKey: true},
                {name: "name", type: "text", nullable: false},
                {name: "tenant_id", type: "text", nullable: true},
                {name: "payload", type: "jsonb", nullable: false},
                {name: "outbox_status", type: "text", nullable: false},
                {name: "created_at", type: "timestamptz", nullable: false},
            ],
            primaryKey: ["id"],
            foreignKeys: [],
            indexes: [{name: "events_outbox_idx", columns: ["outbox_status", "created_at"], unique: false}],
            rowCount: 32,
            sizeBytes: 786_432,
        },
    ]
}

export function demoDatabaseRows(now: number = Date.now()): Record<string, DemoRow[]> {
    const users: DemoRow[] = Array.from({length: 20}, (_, index) => ({
        id: `user_${pad(index + 1)}`,
        tenant_id: ["acme", "globex", "initech"][index % 3],
        email: `operator${pad(index + 1, 2)}@example.test`,
        full_name: `Studio Operator ${index + 1}`,
        role: ["owner", "admin", "operator", "viewer"][index % 4],
        status: ["active", "active", "invited", "suspended"][index % 4],
        password_hash: `demo-hash-${pad(index + 1)}`,
        api_key: `demo-api-key-${pad(index + 1)}`,
        created_at: iso(now, -(index + 1) * 86_400_000),
    }))

    const customers: DemoRow[] = Array.from({length: 36}, (_, index) => ({
        id: `cus_${pad(index + 1)}`,
        tenant_id: ["acme", "globex", "initech"][index % 3],
        email: `customer${pad(index + 1, 2)}@example.test`,
        full_name: `Demo Customer ${index + 1}`,
        country: ["FR", "US", "GB", "DE", "ES", "CA", "BR", "JP"][index % 8],
        plan: ["free", "starter", "growth", "enterprise"][index % 4],
        risk_score: (index * 13) % 100,
        created_at: iso(now, -(index + 1) * 86_400_000),
    }))

    const products: DemoRow[] = Array.from({length: 28}, (_, index) => ({
        id: `prod_${pad(index + 1)}`,
        tenant_id: ["acme", "globex", "initech"][index % 3],
        sku: `SKU-${(index + 1).toString().padStart(5, "0")}`,
        name: `Demo product ${index + 1}`,
        category: ["hardware", "software", "subscription", "service", "accessory"][index % 5],
        price_cents: (19 + ((index * 23) % 480)) * 100,
        stock: (index * 17) % 140,
        active: index % 7 !== 0,
    }))

    const orders: DemoRow[] = Array.from({length: 72}, (_, index) => ({
        id: `order_${pad(index + 1)}`,
        tenant_id: ["acme", "globex", "initech"][index % 3],
        reference: `RA-2026-${pad(index + 1)}`,
        customer_id: `cus_${pad((index % 36) + 1)}`,
        status: ["pending", "paid", "shipped", "delivered", "cancelled", "refunded"][index % 6],
        total_cents: Math.round((49 + ((index * 37) % 950) + (index % 5) * 12.5) * 100),
        currency: ["EUR", "USD", "GBP"][index % 3],
        channel: ["web", "mobile", "store", "partner"][index % 4],
        created_at: iso(now, -(index * 3 + 1) * 3_600_000),
        updated_at: iso(now, -(index * 3) * 3_600_000),
    }))

    const orderItems: DemoRow[] = Array.from({length: 172}, (_, index) => ({
        id: `item_${pad(index + 1)}`,
        order_id: `order_${pad((index % 72) + 1)}`,
        product_id: `prod_${pad((index % 28) + 1)}`,
        quantity: (index % 4) + 1,
        unit_price_cents: (19 + ((index * 23) % 480)) * 100,
    }))

    const invoices: DemoRow[] = Array.from({length: 48}, (_, index) => {
        const status = ["draft", "open", "paid", "paid", "overdue", "void"][index % 6]
        return {
            id: `inv_${pad(index + 1)}`,
            tenant_id: ["acme", "globex", "initech"][index % 3],
            number: `INV-2026-${pad(index + 1)}`,
            order_id: `order_${pad((index % 72) + 1)}`,
            amount_cents: (120 + ((index * 41) % 1_800)) * 100,
            status,
            due_at: iso(now, (index - 10) * 86_400_000).slice(0, 10),
            paid_at: status === "paid" ? iso(now, -(index + 1) * 43_200_000) : null,
        }
    })

    const payments: DemoRow[] = Array.from({length: 48}, (_, index) => ({
        id: `pay_${pad(index + 1)}`,
        invoice_id: `inv_${pad(index + 1)}`,
        provider: ["stripe", "adyen", "paypal"][index % 3],
        status: ["captured", "captured", "pending", "failed", "refunded"][index % 5],
        amount_cents: (120 + ((index * 41) % 1_800)) * 100,
        card_last4: `4${pad((index * 7) % 1_000, 3)}`,
        created_at: iso(now, -(index + 1) * 5_400_000),
    }))

    const auditLogs: DemoRow[] = Array.from({length: 320}, (_, index) => ({
        id: `log_${pad(index + 1)}`,
        tenant_id: ["acme", "globex", "initech"][index % 3],
        actor_id: ["ada", "grace", "linus"][index % 3],
        action: ["crud.list", "crud.update", "playground.run", "database.query", "seeds.apply"][index % 5],
        target: ["commerce.orders", "commerce.customers", "support.tickets", "orders"][index % 4],
        decision: index % 9 === 0 ? "deny" : "allow",
        created_at: iso(now, -(index + 1) * 900_000),
    }))

    const events: DemoRow[] = Array.from({length: 32}, (_, index) => ({
        id: `event_${pad(index + 1)}`,
        name: ["order.created", "order.paid", "invoice.issued", "ticket.opened"][index % 4],
        tenant_id: ["acme", "globex", "initech"][index % 3],
        payload: JSON.stringify({reference: `RA-2026-${pad(index + 1)}`}),
        outbox_status: ["pending", "published", "published", "failed"][index % 4],
        created_at: iso(now, -(index + 1) * 780_000),
    }))

    return {
        users,
        customers,
        products,
        orders,
        order_items: orderItems,
        invoices,
        payments,
        audit_logs: auditLogs,
        events,
    }
}

export function demoHubProjects(): ProjectRegistryEntry[] {
    return [
        {
            id: "acme-production",
            name: "Acme production",
            url: "https://acme.raiton.example/studio",
            environment: "production",
            tokenEnv: "STUDIO_ACME_TOKEN",
            tags: ["production", "commerce"],
        },
        {
            id: "globex-staging",
            name: "Globex staging",
            url: "https://staging.globex.raiton.example/studio",
            environment: "staging",
            tokenEnv: "STUDIO_GLOBEX_TOKEN",
            tags: ["staging", "commerce"],
        },
        {
            id: "initech-sandbox",
            name: "Initech sandbox",
            url: "https://sandbox.initech.raiton.example/studio",
            environment: "sandbox",
            tags: ["sandbox", "experimental"],
        },
        {
            id: "local-demo",
            name: "Local demo",
            url: "http://127.0.0.1:5731/studio",
            environment: "development",
            tags: ["local", "demo"],
        },
    ]
}

export function demoHubFetch(): typeof fetch {
    const projects = demoHubProjects()
    return (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
        const project = projects.find((entry) => url.startsWith(entry.url.replace(/\/+$/, "")))
        if (!project) {
            return new Response(JSON.stringify({error: "not-found"}), {
                status: 404,
                headers: {"content-type": "application/json"},
            })
        }
        if (project.environment === "sandbox") {
            return new Response(JSON.stringify({error: "unavailable"}), {
                status: 503,
                headers: {"content-type": "application/json"},
            })
        }
        const health = project.environment === "staging" ? "degraded" : "ok"
        return new Response(
            JSON.stringify({
                project: project.name,
                environment: project.environment,
                studioVersion: "0.4.0",
                raitonVersion: "6.23.2-beta.51",
                capabilities:
                    health === "degraded"
                        ? ["crud", "data-explorer", "inspectors", "playground"]
                        : [
                              "crud",
                              "data-explorer",
                              "inspectors",
                              "playground",
                              "agent-console",
                              "seeds",
                              "pipelines",
                              "debug-tools",
                              "observability",
                              "database",
                              "hub",
                              "architecture",
                          ],
                health,
            }),
            {status: 200, headers: {"content-type": "application/json"}},
        )
    }) as typeof fetch
}

export function demoStorageStats() {
    return {
        files: 1_284,
        bytes: 3_650_000_000,
        quota: 10_000_000_000,
    }
}

import type {
    AdminAction,
    DatabaseQueryAudit,
    InspectionSession,
    PlaygroundRun,
    ResourceAction,
    ResourceRegistration,
    SavedView,
    StudioResource,
} from "@raiton/studio"

/**
 * Deterministic, non-sensitive demo data for every Studio surface.
 *
 * Every value is generated from an index so the example stays stable across
 * runs and tenants. No real credential, customer or payment is stored here:
 * sensitive-looking fields only contain obvious placeholders.
 */

export type DemoRow = Record<string, unknown>

const TENANTS = ["acme", "globex", "initech"] as const
const ORDER_STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled", "refunded"] as const
const CHANNELS = ["web", "mobile", "store", "partner"] as const
const CURRENCIES = ["EUR", "USD", "GBP"] as const
const PLANS = ["free", "starter", "growth", "enterprise"] as const
const COUNTRIES = ["FR", "US", "GB", "DE", "ES", "CA", "BR", "JP"] as const
const TICKET_STATUSES = ["open", "pending", "waiting-customer", "resolved", "closed"] as const
const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const
const PRODUCT_CATEGORIES = ["hardware", "software", "subscription", "service", "accessory"] as const
const USER_ROLES = ["owner", "admin", "operator", "support", "billing", "viewer"] as const

const pad = (value: number, width = 4) => String(value).padStart(width, "0")

function iso(base: number, offsetMs: number): string {
    return new Date(base + offsetMs).toISOString()
}

function schema(properties: Record<string, unknown>, required: string[] = []) {
    return {type: "object", required, properties}
}

function actions(writeScope = "studio:admin"): ResourceAction[] {
    return [
        {name: "list", kind: "list", label: "List", scope: "studio:read"},
        {name: "read", kind: "read", label: "Read", scope: "studio:read"},
        {name: "create", kind: "create", label: "Create", scope: writeScope},
        {name: "update", kind: "update", label: "Update", scope: writeScope},
        {name: "delete", kind: "delete", label: "Delete", scope: writeScope},
    ]
}

function resource(
    module: string,
    name: string,
    label: string,
    properties: Record<string, unknown>,
    required: string[],
    options: {readOnly?: boolean; permissions?: string[]; writeScope?: string} = {},
): StudioResource {
    const readOnly = options.readOnly ?? false
    return {
        id: `${module}.${name}`,
        module,
        name,
        label,
        readOnly,
        actions: readOnly
            ? [
                  {name: "list", kind: "list", label: "List", scope: "studio:read"},
                  {name: "read", kind: "read", label: "Read", scope: "studio:read"},
              ]
            : actions(options.writeScope),
        permissions: options.permissions ?? ["studio:read"],
        schema: schema(properties, required),
    }
}

export function demoResources(): ResourceRegistration[] {
    return [
        {
            resource: resource(
                "commerce",
                "orders",
                "Orders",
                {
                    id: {type: "string", format: "uuid"},
                    reference: {type: "string", examples: ["RA-2026-0001"]},
                    customerId: {type: "string"},
                    status: {type: "string", enum: [...ORDER_STATUSES]},
                    total: {type: "number", minimum: 0},
                    currency: {type: "string", enum: [...CURRENCIES]},
                    channel: {type: "string", enum: [...CHANNELS]},
                    items: {type: "integer", minimum: 1},
                    tags: {type: "array", items: {type: "string"}},
                    createdAt: {type: "string", format: "date-time"},
                    updatedAt: {type: "string", format: "date-time"},
                },
                ["id", "reference", "status", "total", "currency", "createdAt"],
            ),
        },
        {
            resource: resource(
                "commerce",
                "customers",
                "Customers",
                {
                    id: {type: "string"},
                    email: {type: "string", format: "email"},
                    fullName: {type: "string"},
                    company: {type: "string"},
                    country: {type: "string", enum: [...COUNTRIES]},
                    plan: {type: "string", enum: [...PLANS]},
                    riskScore: {type: "integer", minimum: 0, maximum: 100},
                    status: {type: "string", enum: ["active", "trial", "churned", "blocked"]},
                    tags: {type: "array", items: {type: "string"}},
                    createdAt: {type: "string", format: "date-time"},
                },
                ["id", "email", "fullName", "plan", "status"],
            ),
        },
        {
            resource: resource(
                "commerce",
                "products",
                "Products",
                {
                    id: {type: "string"},
                    sku: {type: "string"},
                    name: {type: "string"},
                    category: {type: "string", enum: [...PRODUCT_CATEGORIES]},
                    price: {type: "number", minimum: 0},
                    stock: {type: "integer", minimum: 0},
                    active: {type: "boolean"},
                    createdAt: {type: "string", format: "date-time"},
                },
                ["id", "sku", "name", "price", "stock"],
            ),
        },
        {
            resource: resource(
                "billing",
                "invoices",
                "Invoices",
                {
                    id: {type: "string"},
                    number: {type: "string"},
                    orderId: {type: "string"},
                    amount: {type: "number", minimum: 0},
                    currency: {type: "string", enum: [...CURRENCIES]},
                    status: {type: "string", enum: ["draft", "open", "paid", "void", "overdue"]},
                    dueAt: {type: "string", format: "date"},
                    paidAt: {type: ["string", "null"], format: "date-time"},
                },
                ["id", "number", "orderId", "amount", "status", "dueAt"],
            ),
        },
        {
            resource: resource(
                "support",
                "tickets",
                "Support tickets",
                {
                    id: {type: "string"},
                    subject: {type: "string"},
                    priority: {type: "string", enum: [...TICKET_PRIORITIES]},
                    status: {type: "string", enum: [...TICKET_STATUSES]},
                    assignee: {type: "string"},
                    customerId: {type: "string"},
                    messages: {type: "integer", minimum: 0},
                    tags: {type: "array", items: {type: "string"}},
                    createdAt: {type: "string", format: "date-time"},
                },
                ["id", "subject", "priority", "status", "assignee"],
            ),
        },
        {
            resource: resource(
                "iam",
                "users",
                "Users",
                {
                    id: {type: "string"},
                    email: {type: "string", format: "email"},
                    displayName: {type: "string"},
                    role: {type: "string", enum: [...USER_ROLES]},
                    status: {type: "string", enum: ["active", "invited", "suspended"]},
                    lastSeenAt: {type: ["string", "null"], format: "date-time"},
                    passwordHash: {type: "string", format: "password"},
                    apiKey: {type: "string", format: "password"},
                },
                ["id", "email", "displayName", "role", "status"],
            ),
            sensitiveFields: ["passwordHash", "apiKey"],
        },
        {
            resource: resource(
                "observability",
                "audit_logs",
                "Audit logs",
                {
                    id: {type: "string"},
                    actorId: {type: "string"},
                    action: {type: "string"},
                    target: {type: "string"},
                    decision: {type: "string", enum: ["allow", "deny"]},
                    createdAt: {type: "string", format: "date-time"},
                },
                ["id", "actorId", "action", "decision", "createdAt"],
                {readOnly: true},
            ),
        },
    ]
}

export function demoResourceRecords(now: number = Date.now()): Record<string, DemoRow[]> {
    const orders: DemoRow[] = []
    for (let index = 0; index < 72; index += 1) {
        const createdAt = iso(now, -(index * 3 + 1) * 3_600_000)
        orders.push({
            id: `order_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            reference: `RA-2026-${pad(index + 1)}`,
            customerId: `cus_${pad((index % 36) + 1)}`,
            status: ORDER_STATUSES[index % ORDER_STATUSES.length],
            total: Math.round((49 + ((index * 37) % 950) + (index % 5) * 12.5) * 100) / 100,
            currency: CURRENCIES[index % CURRENCIES.length],
            channel: CHANNELS[index % CHANNELS.length],
            items: (index % 6) + 1,
            tags: [index % 2 === 0 ? "priority" : "standard", index % 3 === 0 ? "gift" : "direct"],
            createdAt,
            updatedAt: iso(now, -(index * 3) * 3_600_000),
        })
    }

    const customers: DemoRow[] = []
    for (let index = 0; index < 36; index += 1) {
        customers.push({
            id: `cus_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            email: `customer${pad(index + 1, 2)}@example.test`,
            fullName: `Demo Customer ${index + 1}`,
            company: `Example Company ${((index % 12) + 1).toString().padStart(2, "0")}`,
            country: COUNTRIES[index % COUNTRIES.length],
            plan: PLANS[index % PLANS.length],
            riskScore: (index * 13) % 100,
            status: ["active", "active", "trial", "churned", "blocked"][index % 5],
            tags: index % 4 === 0 ? ["vip", "newsletter"] : ["newsletter"],
            createdAt: iso(now, -(index + 1) * 86_400_000),
        })
    }

    const products: DemoRow[] = []
    for (let index = 0; index < 28; index += 1) {
        products.push({
            id: `prod_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            sku: `SKU-${(index + 1).toString().padStart(5, "0")}`,
            name: `Demo product ${index + 1}`,
            category: PRODUCT_CATEGORIES[index % PRODUCT_CATEGORIES.length],
            price: Math.round((19 + ((index * 23) % 480)) * 100) / 100,
            stock: (index * 17) % 140,
            active: index % 7 !== 0,
            createdAt: iso(now, -(index + 1) * 172_800_000),
        })
    }

    const invoices: DemoRow[] = []
    for (let index = 0; index < 48; index += 1) {
        const status = ["draft", "open", "paid", "paid", "overdue", "void"][index % 6]
        invoices.push({
            id: `inv_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            number: `INV-2026-${pad(index + 1)}`,
            orderId: `order_${pad((index % 72) + 1)}`,
            amount: Math.round((120 + ((index * 41) % 1_800)) * 100) / 100,
            currency: CURRENCIES[index % CURRENCIES.length],
            status,
            dueAt: iso(now, (index - 10) * 86_400_000).slice(0, 10),
            paidAt: status === "paid" ? iso(now, -(index + 1) * 43_200_000) : null,
        })
    }

    const tickets: DemoRow[] = []
    for (let index = 0; index < 42; index += 1) {
        tickets.push({
            id: `ticket_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            subject: `Support request ${index + 1}: ${["billing", "delivery", "account", "integration"][index % 4]}`,
            priority: TICKET_PRIORITIES[index % TICKET_PRIORITIES.length],
            status: TICKET_STATUSES[index % TICKET_STATUSES.length],
            assignee: ["ada", "grace", "linus", "margaret"][index % 4],
            customerId: `cus_${pad((index % 36) + 1)}`,
            messages: (index % 9) + 1,
            tags: [["billing", "refund"], ["delivery", "late"], ["account", "access"], ["integration", "webhook"]][
                index % 4
            ],
            createdAt: iso(now, -(index * 7 + 1) * 3_600_000),
        })
    }

    const users: DemoRow[] = []
    for (let index = 0; index < 20; index += 1) {
        users.push({
            id: `user_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            email: `operator${pad(index + 1, 2)}@example.test`,
            displayName: `Studio Operator ${index + 1}`,
            role: USER_ROLES[index % USER_ROLES.length],
            status: ["active", "active", "invited", "suspended"][index % 4],
            lastSeenAt: index % 5 === 0 ? null : iso(now, -(index + 1) * 1_800_000),
            passwordHash: `demo-hash-${pad(index + 1)}`,
            apiKey: `demo-api-key-${pad(index + 1)}`,
        })
    }

    const auditLogs: DemoRow[] = []
    for (let index = 0; index < 32; index += 1) {
        auditLogs.push({
            id: `log_${pad(index + 1)}`,
            tenantId: TENANTS[index % TENANTS.length],
            actorId: ["ada", "grace", "linus"][index % 3],
            action: ["crud.list", "crud.update", "playground.run", "database.query", "seeds.apply"][index % 5],
            target: ["commerce.orders", "commerce.customers", "support.tickets", "orders"][index % 4],
            decision: index % 9 === 0 ? "deny" : "allow",
            createdAt: iso(now, -(index + 1) * 900_000),
        })
    }

    return {
        "commerce.orders": orders,
        "commerce.customers": customers,
        "commerce.products": products,
        "billing.invoices": invoices,
        "support.tickets": tickets,
        "iam.users": users,
        "observability.audit_logs": auditLogs,
    }
}

export function demoSavedViews(now: number = Date.now()): SavedView[] {
    return [
        {
            id: "view-orders-revenue",
            resourceId: "commerce.orders",
            name: "High value paid orders",
            columns: ["reference", "status", "total", "currency", "channel", "createdAt"],
            filters: [
                {field: "status", operator: "eq", value: "paid"},
                {field: "total", operator: "gte", value: 200},
            ],
            sort: [{field: "total", direction: "desc"}],
            ownerId: "ada",
            tenantId: null,
            shared: true,
            createdAt: iso(now, -86_400_000),
        },
        {
            id: "view-orders-open",
            resourceId: "commerce.orders",
            name: "Everything still pending",
            columns: ["reference", "customerId", "status", "total", "createdAt"],
            filters: [{field: "status", operator: "in", value: ["pending", "paid"]}],
            sort: [{field: "createdAt", direction: "asc"}],
            ownerId: "ada",
            tenantId: null,
            shared: true,
            createdAt: iso(now, -172_800_000),
        },
        {
            id: "view-customers-risk",
            resourceId: "commerce.customers",
            name: "At-risk customers",
            columns: ["email", "plan", "riskScore", "status", "country"],
            filters: [{field: "riskScore", operator: "gte", value: 60}],
            sort: [{field: "riskScore", direction: "desc"}],
            ownerId: "grace",
            tenantId: null,
            shared: true,
            createdAt: iso(now, -259_200_000),
        },
        {
            id: "view-tickets-urgent",
            resourceId: "support.tickets",
            name: "Urgent open tickets",
            columns: ["subject", "priority", "status", "assignee", "messages"],
            filters: [
                {field: "priority", operator: "eq", value: "urgent"},
                {field: "status", operator: "neq", value: "closed"},
            ],
            sort: [{field: "createdAt", direction: "asc"}],
            ownerId: "linus",
            tenantId: null,
            shared: false,
            createdAt: iso(now, -345_600_000),
        },
        {
            id: "view-invoices-overdue",
            resourceId: "billing.invoices",
            name: "Overdue invoices",
            columns: ["number", "orderId", "amount", "status", "dueAt"],
            filters: [{field: "status", operator: "eq", value: "overdue"}],
            sort: [{field: "amount", direction: "desc"}],
            ownerId: "grace",
            tenantId: "acme",
            shared: true,
            createdAt: iso(now, -432_000_000),
        },
        {
            id: "view-products-stock",
            resourceId: "commerce.products",
            name: "Low stock products",
            columns: ["sku", "name", "category", "price", "stock", "active"],
            filters: [{field: "stock", operator: "lte", value: 20}],
            sort: [{field: "stock", direction: "asc"}],
            ownerId: "linus",
            tenantId: "globex",
            shared: true,
            createdAt: iso(now, -518_400_000),
        },
    ]
}

export function demoPlaygroundRuns(now: number = Date.now()): PlaygroundRun[] {
    const definitions: Array<Omit<PlaygroundRun, "id" | "createdAt" | "requestId">> = [
        {
            kind: "query",
            target: "commerce.orders.list",
            input: {limit: 5, sort: "total:desc"},
            output: {items: 5, total: 72},
            status: "success",
            durationMs: 18,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "query",
            target: "commerce.customers.list",
            input: {filter: '[{"field":"riskScore","operator":"gte","value":60}]'},
            output: {items: 10, total: 10},
            status: "success",
            durationMs: 12,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "command",
            target: "commerce.orders.update",
            input: {id: "order_0001", data: {status: "paid"}},
            output: {id: "order_0001", status: "paid"},
            status: "success",
            durationMs: 24,
            actorId: "grace",
            tenantId: "acme",
        },
        {
            kind: "query",
            target: "support.tickets.list",
            input: {limit: 10, filter: '[{"field":"priority","operator":"eq","value":"urgent"}]'},
            output: {items: 10, total: 10},
            status: "success",
            durationMs: 9,
            actorId: "linus",
            tenantId: null,
        },
        {
            kind: "command",
            target: "billing.invoices.create",
            input: {data: {number: "INV-2026-9999", amount: 420, status: "draft"}},
            output: {id: "inv_demo"},
            status: "success",
            durationMs: 31,
            actorId: "grace",
            tenantId: "acme",
        },
        {
            kind: "route",
            target: "GET /api/studio/health",
            input: {},
            output: {status: "healthy"},
            status: "success",
            durationMs: 3,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "route",
            target: "POST /api/studio/actions",
            input: {action: "orders.replay", resource: "order_42"},
            output: {decision: "allowed"},
            status: "success",
            durationMs: 7,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "mcp",
            target: "studio.query",
            input: {module: "commerce", resource: "orders", limit: 3},
            output: {items: 3},
            status: "success",
            durationMs: 15,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "command",
            target: "iam.users.create",
            input: {data: {email: "blocked@example.test"}},
            output: {error: "STUDIO_PERMISSION_DENIED"},
            status: "error",
            durationMs: 4,
            actorId: "grace",
            tenantId: "acme",
        },
        {
            kind: "query",
            target: "commerce.orders.read",
            input: {id: "order_9999"},
            output: {error: "STUDIO_NOT_FOUND"},
            status: "error",
            durationMs: 2,
            actorId: "linus",
            tenantId: null,
        },
        {
            kind: "route",
            target: "GET /api/studio/database/schema",
            input: {},
            status: "timeout",
            output: {error: "STUDIO_DATABASE_TIMEOUT"},
            durationMs: 5_000,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "mcp",
            target: "studio.observe",
            input: {view: "summary"},
            output: {observabilityEnabled: true},
            status: "success",
            durationMs: 8,
            actorId: "ada",
            tenantId: null,
        },
        {
            kind: "query",
            target: "observability.audit_logs.list",
            input: {limit: 20},
            output: {items: 20, total: 32},
            status: "success",
            durationMs: 11,
            actorId: "linus",
            tenantId: "globex",
        },
        {
            kind: "command",
            target: "commerce.orders.delete",
            input: {id: "order_0072"},
            output: {id: "order_0072", deleted: true},
            status: "success",
            durationMs: 19,
            actorId: "ada",
            tenantId: null,
        },
    ]

    return definitions.map((definition, index) => ({
        ...definition,
        id: `play-${pad(index + 1, 6)}`,
        requestId: `req-play-${pad(index + 1, 4)}`,
        createdAt: iso(now, -(index + 1) * 600_000),
    }))
}

export function demoAdminActions(now: number = Date.now()): AdminAction[] {
    const actions = [
        "crud.list",
        "crud.read",
        "crud.create",
        "crud.update",
        "crud.delete",
        "crud.export",
        "saved-view.create",
        "saved-view.update",
        "playground.run",
        "inspectors.jobs",
        "inspectors.replay-job",
        "agents.approve",
        "pipelines.snapshot",
        "debug.replay",
        "database.query",
        "database.write",
        "seeds.apply",
        "architecture.export",
        "mcp:studio.query",
        "hub.summary",
        "session.read",
        "diagnostics.read",
        "config.read",
        "action.perform",
    ]

    return actions.map((action, index) => ({
        id: `audit-${pad(index + 1, 6)}`,
        actorId: ["ada", "grace", "linus", "margaret"][index % 4],
        tenantId: TENANTS[index % TENANTS.length],
        action,
        target: ["commerce.orders", "commerce.customers", "support.tickets", "billing.invoices"][index % 4],
        before: index % 3 === 0 ? {status: "pending"} : undefined,
        after: {ok: index % 7 !== 0},
        decision: index % 7 === 0 ? "deny" : "allow",
        requestId: `req-audit-${pad(index + 1, 4)}`,
        createdAt: iso(now, -(index + 1) * 420_000),
    }))
}

export function demoInspectionSessions(now: number = Date.now()): InspectionSession[] {
    const kinds: InspectionSession["kind"][] = ["queue", "event", "outbox", "agent"]
    return kinds.flatMap((kind, kindIndex) =>
        [0, 1].map((offset) => ({
            id: `inspect-${kind}-${kindIndex}-${offset}`,
            kind,
            target: ["orders", "emails", "payments", "order.created", "agent-run-0001"][(kindIndex + offset) % 5],
            filters: [],
            actorId: ["ada", "grace"][offset % 2],
            tenantId: offset === 0 ? null : TENANTS[(kindIndex + offset) % TENANTS.length],
            expiresAt: iso(now, 15 * 60_000 + offset * 60_000),
        })),
    )
}

export function demoQueryAudits(now: number = Date.now()): DatabaseQueryAudit[] {
    const definitions: Array<Pick<DatabaseQueryAudit, "sqlPreview" | "mode" | "decision" | "rowCount">> = [
        {sqlPreview: "SELECT * FROM orders LIMIT 50", mode: "read", decision: "allow", rowCount: 50},
        {sqlPreview: "SELECT * FROM customers WHERE risk_score >= 60 LIMIT 50", mode: "read", decision: "allow", rowCount: 14},
        {sqlPreview: "SELECT count(*) FROM invoices", mode: "read", decision: "allow", rowCount: 1},
        {sqlPreview: "UPDATE orders SET status = 'paid' WHERE id = 'order_0001'", mode: "write", decision: "allow", rowCount: 1},
        {sqlPreview: "UPDATE orders SET status = 'paid'", mode: "write", decision: "deny", rowCount: 0},
        {sqlPreview: "DELETE FROM sessions WHERE id = 'sess_42'", mode: "write", decision: "allow", rowCount: 1},
        {sqlPreview: "SELECT * FROM users LIMIT 1000", mode: "read", decision: "allow", rowCount: 20},
        {sqlPreview: "SELECT * FROM events WHERE outbox_status = 'failed'", mode: "read", decision: "allow", rowCount: 3},
        {sqlPreview: "DELETE FROM audit_logs WHERE id = 'log_1'", mode: "write", decision: "deny", rowCount: 0},
        {sqlPreview: "SELECT * FROM products ORDER BY stock ASC LIMIT 25", mode: "read", decision: "allow", rowCount: 25},
    ]

    return definitions.map((definition, index) => ({
        id: `query-${pad(index + 1, 5)}`,
        actorId: ["ada", "grace", "linus"][index % 3],
        tenantId: index % 2 === 0 ? null : TENANTS[index % TENANTS.length],
        sqlHash: `sha256-demo-${pad(index + 1, 4)}`,
        sqlPreview: definition.sqlPreview,
        mode: definition.mode,
        decision: definition.decision,
        durationMs: 2 + ((index * 7) % 60),
        rowCount: definition.rowCount,
        createdAt: iso(now, -(index + 1) * 540_000),
    }))
}

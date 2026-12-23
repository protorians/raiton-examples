import {
    GatewayRuntime,
    type ConfigRevision,
    type Consumer,
    type GatewayHostResolver,
    type GatewayHooks,
    type GatewayKernel,
    type GatewayOperationContext,
    type GatewayPrincipal,
    type GatewaySpan,
    type GatewayTransport,
    type GatewayTransportRequest,
    type GatewayTransportResponse,
    type Policy,
    type Route,
    type Service,
    type ServiceIdentity,
} from "@raiton/gateway"

/**
 * Deterministic demo domain for the gateway example.
 *
 * Every credential below is an explicit placeholder used by the bundled HTTP
 * routes and tests; none is a real secret and none is written to logs.
 */
export const DEMO_ENVIRONMENT = "default"
export const DEMO_SERVICE_NAME = "orders"
export const DEMO_POLICY_NAME = "orders-read"
export const DEMO_ROUTE_NAME = "orders-edge"
export const DEMO_ADMIN_SCOPE = "gateway:admin"

export const DEMO_CONSUMERS = {
    storefront: {id: "consumer-1", name: "Demo storefront"},
    limited: {id: "consumer-2", name: "Demo limited client"},
} as const

export const DEMO_TOKENS = {
    consumer: "demo-consumer",
    readonly: "demo-readonly",
    outsider: "demo-outsider",
    admin: "demo-admin",
} as const

export const DEMO_ADMIN_CONTEXT: GatewayOperationContext = {
    actorId: "demo-admin",
    tenantId: null,
    environment: DEMO_ENVIRONMENT,
    scopes: [DEMO_ADMIN_SCOPE],
}

function headerOf(request: any, name: string): string | undefined {
    const headers = request?.headers ?? {}
    const target = name.toLowerCase()
    if (typeof headers.get === "function") {
        const value = headers.get(name) ?? headers.get(target)
        return value === null || value === undefined ? undefined : String(value)
    }
    const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === target)
    return entry && entry[1] !== undefined && entry[1] !== null ? String(entry[1]) : undefined
}

function bearerToken(request: any): string | null {
    const raw = headerOf(request, "authorization")?.trim()
    if (!raw) return null
    const match = /^Bearer\s+(.+)$/i.exec(raw)
    return match?.[1]?.trim() ?? null
}

const DEMO_PRINCIPALS: Record<string, GatewayPrincipal> = {
    [DEMO_TOKENS.consumer]: {
        subject: DEMO_CONSUMERS.storefront.id,
        tenantId: null,
        consumerId: DEMO_CONSUMERS.storefront.id,
        scopes: ["orders:read"],
    },
    [DEMO_TOKENS.readonly]: {
        subject: DEMO_CONSUMERS.storefront.id,
        tenantId: null,
        consumerId: DEMO_CONSUMERS.storefront.id,
        scopes: [],
    },
    [DEMO_TOKENS.outsider]: {
        subject: DEMO_CONSUMERS.limited.id,
        tenantId: null,
        consumerId: DEMO_CONSUMERS.limited.id,
        scopes: ["orders:read"],
    },
    [DEMO_TOKENS.admin]: {
        subject: "demo-admin",
        tenantId: null,
        scopes: [DEMO_ADMIN_SCOPE],
    },
}

export const demoGatewayHooks: GatewayHooks = {
    authorizeControlPlane: ({scopes}) =>
        Array.isArray(scopes) && scopes.includes(DEMO_ADMIN_SCOPE),
    authenticate: (request) => {
        const token = bearerToken(request)
        if (!token) return null
        const principal = DEMO_PRINCIPALS[token]
        if (!principal) return null
        return {...principal, scopes: [...principal.scopes]}
    },
    recordSpan: (span) => {
        demoSpans.push(span)
        if (demoSpans.length > 50) demoSpans.shift()
    },
}

/**
 * Deterministic host resolver: upstream hostnames resolve to a private
 * documentation address. `ssrf.allowPrivate` stays true in the example; the
 * resolver performs no DNS lookup and opens no socket.
 */
export const demoResolveHost: GatewayHostResolver = async () => [
    {address: "10.0.0.5", family: 4},
]

export interface DemoUpstreamCall {
    method: string
    url: string
    headerNames: string[]
    hasGatewayContext: boolean
}

/**
 * In-memory upstream transport. It records header *names* only (never values)
 * so the example can prove that credentials and spoofed identity headers are
 * stripped before the upstream call.
 */
export class DemoGatewayTransport implements GatewayTransport {
    private readonly calls: DemoUpstreamCall[] = []

    async send(request: GatewayTransportRequest): Promise<GatewayTransportResponse> {
        const url = new URL(request.url)
        const headerNames = Object.keys(request.headers ?? {})
            .map((name) => name.toLowerCase())
            .sort()
        this.calls.push({
            method: request.method.toUpperCase(),
            url: request.url,
            headerNames,
            hasGatewayContext: headerNames.includes("x-raiton-gateway-context"),
        })
        if (this.calls.length > 50) this.calls.shift()

        const json = (status: number, payload: unknown): GatewayTransportResponse => ({
            status,
            headers: {
                "content-type": "application/json",
                "x-orders-upstream": "demo",
            },
            body: JSON.stringify(payload),
        })

        if (url.pathname === "/health") {
            return json(200, {status: "ok", service: DEMO_SERVICE_NAME})
        }

        const order = /^\/v1\/([A-Za-z0-9_-]+)$/.exec(url.pathname)
        if (request.method.toUpperCase() === "GET" && order) {
            return json(200, {
                order: {
                    id: order[1],
                    status: "confirmed",
                    customer: "demo-customer",
                },
                upstream: "orders.internal",
                path: url.pathname,
            })
        }

        return json(404, {error: "not_found", path: url.pathname})
    }

    listCalls(): DemoUpstreamCall[] {
        return this.calls.map((call) => ({...call, headerNames: [...call.headerNames]}))
    }

    reset(): void {
        this.calls.length = 0
    }
}

export const demoGatewayTransport = new DemoGatewayTransport()
export const demoSpans: GatewaySpan[] = []

export function resetDemoTelemetry(): void {
    demoGatewayTransport.reset()
    demoSpans.length = 0
}

export interface DemoSeed {
    service: Service
    consumers: Consumer[]
    identity: ServiceIdentity
    policy: Policy
    route: Route
    revision: ConfigRevision
}

const seeds = new WeakMap<GatewayKernel, Promise<DemoSeed>>()

/**
 * Seed the registry, policy, route and published revision once per kernel.
 * The promise is cached before the first await so concurrent HTTP requests
 * share a single seed and never create duplicates.
 */
export function ensureDemoSeed(kernel: GatewayKernel = GatewayRuntime.require()): Promise<DemoSeed> {
    const existing = seeds.get(kernel)
    if (existing) return existing
    const pending = seedDemo(kernel).catch((error) => {
        seeds.delete(kernel)
        throw error
    })
    seeds.set(kernel, pending)
    return pending
}

async function seedDemo(kernel: GatewayKernel): Promise<DemoSeed> {
    const ctx = DEMO_ADMIN_CONTEXT

    const storefront = await kernel.adapter.consumers.create({
        id: DEMO_CONSUMERS.storefront.id,
        tenantId: null,
        environment: DEMO_ENVIRONMENT,
        name: DEMO_CONSUMERS.storefront.name,
        authType: "custom",
        status: "active",
    })
    const limited = await kernel.adapter.consumers.create({
        id: DEMO_CONSUMERS.limited.id,
        tenantId: null,
        environment: DEMO_ENVIRONMENT,
        name: DEMO_CONSUMERS.limited.name,
        authType: "custom",
        status: "active",
    })

    const service = await kernel.registry.create({
        name: DEMO_SERVICE_NAME,
        ownerId: "platform-demo",
        contractVersion: "1.0.0",
        declaredCapabilities: ["orders:read"],
        endpoints: [{url: "http://orders.internal", weight: 1}],
        metadata: {demo: true},
    }, ctx)

    // The plaintext credential is returned once by the gateway and never kept:
    // only the hashed identity is stored in the adapter.
    const {identity} = await kernel.identity.createCredential(service.id, ctx)

    const policy = await kernel.policies.create({
        name: DEMO_POLICY_NAME,
        effect: "allow",
        callers: {consumers: [DEMO_CONSUMERS.storefront.id]},
        targets: {serviceIds: [service.id]},
        requiredScopes: ["orders:read"],
        methods: ["GET"],
        headerRules: {
            strip: ["x-internal-token"],
            inject: {"x-gateway-demo": "orders"},
        },
        status: "active",
    }, ctx)

    const route = await kernel.routing.create({
        name: DEMO_ROUTE_NAME,
        mode: "edge",
        match: {pathPrefix: "/orders", method: "GET"},
        targetServiceId: service.id,
        policyIds: [policy.id],
        rewrite: {replacePrefix: "/v1"},
        contractRange: "^1.0.0",
        status: "active",
    }, ctx)

    const revision = await kernel.revisions.publish(ctx)

    return {
        service,
        consumers: [storefront as Consumer, limited as Consumer],
        identity,
        policy,
        route,
        revision,
    }
}

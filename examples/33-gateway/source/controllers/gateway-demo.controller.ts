import {Body, Controllable, Get, Post} from "raiton/framework"
import {
    GatewayRuntime,
    gatewayHealth,
    isGatewayError,
    type GatewayOperationContext,
    type ServiceTokenClaims,
} from "@raiton/gateway"
import {
    DEMO_ADMIN_CONTEXT,
    DEMO_ADMIN_SCOPE,
    DEMO_CONSUMERS,
    DEMO_ENVIRONMENT,
    DEMO_TOKENS,
    demoGatewayTransport,
    demoSpans,
    ensureDemoSeed,
} from "../gateway/demo.ts"

interface EdgeBody {
    method?: string
    path?: string
    host?: string
    token?: string
    headers?: Record<string, string>
}

interface SimulateBody {
    mode?: "edge" | "service"
    path?: string
    method?: string
    host?: string
    caller?: {
        type?: "consumer" | "service"
        id?: string
    }
    scopes?: string[]
}

interface TokenBody {
    audience?: string
    scopes?: string[]
}

function parseBody(body: string | Uint8Array | null | undefined): unknown {
    if (body === null || body === undefined) return null
    const text = typeof body === "string" ? body : new TextDecoder().decode(body)
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}

/**
 * Host surface around the bridged @raiton/gateway kernel.
 *
 * The control plane itself lives at `/api/gateway/*` (mounted by the Bolt).
 * This controller seeds demo data once per kernel and drives the edge service
 * with explicit paths, independent of the HTTP mount prefix.
 */
@Controllable("/gateway-demo")
export class GatewayDemoController {
    @Get("/overview")
    async overview() {
        const kernel = GatewayRuntime.require()
        const [health, seed] = await Promise.all([gatewayHealth(kernel), ensureDemoSeed(kernel)])

        return {
            plugin: "raiton-gateway",
            environment: kernel.config.environment,
            capabilities: kernel.config.capabilities,
            health,
            seed: {
                service: {
                    id: seed.service.id,
                    name: seed.service.name,
                    endpoints: seed.service.endpoints.map((endpoint) => endpoint.url),
                },
                identity: {
                    id: seed.identity.id,
                    keyId: seed.identity.keyId,
                    credentialPrefix: seed.identity.credentialPrefix,
                    status: seed.identity.status,
                },
                policy: {
                    id: seed.policy.id,
                    name: seed.policy.name,
                    effect: seed.policy.effect,
                    requiredScopes: seed.policy.requiredScopes,
                },
                route: {
                    id: seed.route.id,
                    name: seed.route.name,
                    mode: seed.route.mode,
                    match: seed.route.match,
                    rewrite: seed.route.rewrite ?? null,
                },
                revision: {
                    revision: seed.revision.revision,
                    checksum: seed.revision.checksum,
                },
                consumers: seed.consumers.map((consumer) => ({
                    id: consumer.id,
                    name: consumer.name,
                })),
            },
            demoPrincipals: [
                {label: "consumer", token: DEMO_TOKENS.consumer, scopes: ["orders:read"]},
                {label: "readonly", token: DEMO_TOKENS.readonly, scopes: []},
                {label: "outsider", token: DEMO_TOKENS.outsider, scopes: ["orders:read"]},
                {label: "admin", token: DEMO_TOKENS.admin, scopes: [DEMO_ADMIN_SCOPE]},
            ],
            upstreamCalls: demoGatewayTransport.listCalls().slice(-5),
            spans: demoSpans.slice(-5).map((span) => ({
                name: span.name,
                attributes: span.attributes,
            })),
        }
    }

    /**
     * Runs one edge decision end to end. The result is always explicit:
     * `{allowed: true, status, headers, body}` or the fail-closed gateway code.
     */
    @Post("/edge")
    async edge(@Body() body: EdgeBody) {
        const kernel = GatewayRuntime.require()
        await ensureDemoSeed(kernel)

        const input = body ?? {}
        const method = (input.method ?? "GET").toUpperCase()
        const path = input.path?.trim() || "/orders/42"
        const headers: Record<string, string> = {
            accept: "application/json",
            ...(input.headers ?? {}),
        }
        const hasAuthorization = Object.keys(headers).some((name) => name.toLowerCase() === "authorization")
        if (!hasAuthorization) {
            const token = input.token === undefined ? DEMO_TOKENS.consumer : input.token.trim()
            if (token) headers.authorization = `Bearer ${token}`
        }

        try {
            const response = await kernel.edge.handle({
                method,
                path,
                host: input.host?.trim() || "api.demo.local",
                headers,
            })
            return {
                allowed: true,
                status: response.status,
                headers: response.headers,
                body: parseBody(response.body),
            }
        } catch (error) {
            if (!isGatewayError(error)) throw error
            return {
                allowed: false,
                code: error.code,
                status: error.status,
                details: error.details ?? null,
            }
        }
    }

    @Post("/simulate")
    async simulate(@Body() body: SimulateBody) {
        const kernel = GatewayRuntime.require()
        await ensureDemoSeed(kernel)

        const input = body ?? {}
        const result = await kernel.observability.simulateRoute({
            mode: input.mode === "service" ? "service" : "edge",
            path: input.path?.trim() || "/orders/42",
            method: (input.method ?? "GET").toUpperCase(),
            host: input.host ?? null,
            caller: {
                type: input.caller?.type === "service" ? "service" : "consumer",
                id: input.caller?.id?.trim() || DEMO_CONSUMERS.storefront.id,
            },
            scopes: Array.isArray(input.scopes) ? input.scopes.map(String) : ["orders:read"],
        })
        return {
            ...result,
            routeId: result.matchedRouteId,
        }
    }

    /**
     * Issues a short-lived signed service token for the demo service and
     * verifies it immediately (audience and scopes included).
     */
    @Post("/token")
    async token(@Body() body: TokenBody) {
        const kernel = GatewayRuntime.require()
        const seed = await ensureDemoSeed(kernel)
        const input = body ?? {}
        const audience = input.audience?.trim() || "orders"
        const scopes = Array.isArray(input.scopes) ? input.scopes.map(String) : ["orders:read"]

        const issued = await kernel.identity.issueToken({
            serviceId: seed.service.id,
            audience,
            scopes,
        }, DEMO_ADMIN_CONTEXT)

        const verified = await kernel.identity.verifyToken(issued.token, {
            audience,
            requiredScopes: scopes,
            skipReplay: true,
        })

        const claims: ServiceTokenClaims = issued.claims
        return {
            token: issued.token,
            tokenType: "Bearer",
            expiresAt: issued.expiresAt,
            claims,
            verified: {
                subject: verified.sub,
                audience: verified.aud,
                scopes: verified.scp,
            },
        }
    }

    /**
     * Lists gateway decisions (edge proxy and control plane) newest first,
     * merged from the audit records and decision logs by the observability
     * service.
     */
    @Get("/audit")
    async audit() {
        const kernel = GatewayRuntime.require()
        await ensureDemoSeed(kernel)

        const ctx: GatewayOperationContext = {
            tenantId: null,
            environment: DEMO_ENVIRONMENT,
        }
        const decisions = await kernel.observability.listDecisions({limit: 20}, ctx)

        return {
            count: decisions.length,
            decisions: decisions.map((decision) => ({
                id: decision.id,
                actorId: decision.actorId,
                actorType: decision.actorType,
                action: decision.action,
                mode: decision.mode ?? null,
                outcome: decision.outcome,
                reasonCode: decision.reasonCode,
                routeId: decision.routeId ?? null,
                policyIds: decision.policyIds,
                statusCode: decision.statusCode,
                correlationId: decision.correlationId,
                createdAt: decision.createdAt,
            })),
        }
    }
}

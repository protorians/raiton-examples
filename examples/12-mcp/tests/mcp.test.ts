import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, getMcpServerMetadata} from "raiton/core"
import {mcpPlugin} from "raiton/framework"
import {CatalogService} from "../source/catalog/catalog.service.ts"
import {CatalogMcpServer} from "../source/mcp/catalog.mcp.ts"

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

function catalog(): CatalogService {
    return Application.container.get<CatalogService>("CatalogService")!
}

function createApp() {
    const app = new Application({prefix: "/api"})
    app.register(mcpPlugin({path: "/mcp", enableGet: true}))
    return app
}

async function request(
    app: Application,
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
) {
    const reply = new MockReply()
    const requestHeaders = new Headers(headers)
    if (body !== undefined) requestHeaders.set("content-type", "application/json")
    await app.handle({method, url, headers: requestHeaders, body}, reply as any)
    return reply
}

function rpc(
    app: Application,
    method: string,
    params?: unknown,
    headers: Record<string, string> = {},
) {
    return request(app, "POST", "/api/mcp", {
        jsonrpc: "2.0",
        id: 1,
        method,
        ...(params !== undefined ? {params} : {}),
    }, headers)
}

beforeEach(() => {
    catalog().reset()
})

describe("12 — MCP", () => {
    it("déclare un serveur MCP et ses éléments", () => {
        const metadata = getMcpServerMetadata(CatalogMcpServer.prototype)

        expect(metadata.name).toBe("catalog")
        expect(metadata.version).toBe("1.0.0")
        expect(metadata.path).toBe("/mcp")
        expect(metadata.tools.map((tool) => tool.name)).toContain("search_products")
        expect(metadata.tools.map((tool) => tool.name)).toContain("delete_product")
        expect(metadata.prompts.map((prompt) => prompt.name)).toContain("product-brief")
        expect(metadata.resources.map((resource) => resource.uri)).toContain("catalog://summary")
        expect(metadata.resourceTemplates.map((template) => template.uri)).toContain("product://{id}")
    })

    it("négocie l'initialisation et déclare ses capacités", async () => {
        const reply = await rpc(createApp(), "initialize", {protocolVersion: "2024-11-05"})

        expect(reply.statusCode).toBe(200)
        expect(reply.body.result.serverInfo).toEqual({name: "catalog", version: "1.0.0"})
        expect(reply.body.result.protocolVersion).toBe("2024-11-05")
        expect(reply.body.result.capabilities.tools).toEqual({listChanged: false})
        expect(reply.body.result.instructions).toContain("search_products")
        expect(reply.headers.get("mcp-session-id")).toBeString()
    })

    it("refuse une version de protocole non supportée", async () => {
        const reply = await rpc(createApp(), "initialize", {protocolVersion: "1999-01-01"})

        expect(reply.statusCode).toBe(406)
        expect(reply.body.error.code).toBe(-32600)
    })

    it("liste les outils exposés et masque les outils destructifs", async () => {
        const reply = await rpc(createApp(), "tools/list")

        expect(reply.statusCode).toBe(200)
        const tools = reply.body.result.tools as any[]
        const names = tools.map((tool) => tool.name)

        expect(names).toContain("search_products")
        expect(names).toContain("get_product")
        expect(names).toContain("add_stock")
        expect(names).not.toContain("delete_product")

        const search = tools.find((tool) => tool.name === "search_products")
        expect(search.inputSchema.properties.query.type).toBe("string")
        expect(search.inputSchema.required).toContain("query")
        expect(search.annotations.readOnlyHint).toBe(true)
    })

    it("appelle un outil et renvoie du contenu structuré", async () => {
        const app = createApp()

        const reply = await rpc(app, "tools/call", {
            name: "search_products",
            arguments: {query: "clavier", limit: 3},
        })

        expect(reply.statusCode).toBe(200)
        expect(reply.body.result.isError).toBe(false)
        expect(reply.body.result.structuredContent.count).toBe(1)
        expect(reply.body.result.structuredContent.items[0].id).toBe("p-keyboard")
        expect(reply.body.result.content[0].type).toBe("text")
        expect(JSON.parse(reply.body.result.content[0].text).count).toBe(1)
    })

    it("valide les arguments requis d'un outil", async () => {
        const reply = await rpc(createApp(), "tools/call", {
            name: "search_products",
            arguments: {},
        })

        expect(reply.body.result.isError).toBe(true)
        expect(reply.body.result.structuredContent.code).toBe("MCP_INVALID_ARGUMENTS")
    })

    it("applique les scopes et autorise l'appel avec le bon en-tête", async () => {
        const app = createApp()

        const forbidden = await rpc(app, "tools/call", {
            name: "add_stock",
            arguments: {id: "p-keyboard", amount: 3},
        })
        expect(forbidden.body.result.isError).toBe(true)
        expect(forbidden.body.result.structuredContent.code).toBe("MCP_FORBIDDEN")
        expect(catalog().get("p-keyboard")?.stock).toBe(12)

        const allowed = await rpc(app, "tools/call", {
            name: "add_stock",
            arguments: {id: "p-keyboard", amount: 3},
        }, {"x-mcp-scopes": "catalog:write", "x-mcp-actor": "test-agent"})

        expect(allowed.body.result.isError).toBe(false)
        expect(allowed.body.result.structuredContent.stock).toBe(15)
        expect(catalog().get("p-keyboard")?.stock).toBe(15)
    })

    it("ne peut pas appeler un outil destructif masqué", async () => {
        const reply = await rpc(createApp(), "tools/call", {
            name: "delete_product",
            arguments: {id: "p-desk"},
        }, {"x-mcp-scopes": "catalog:write"})

        expect(reply.body.error.code).toBe(-32601)
        expect(reply.body.error.message).toContain("delete_product")
        expect(catalog().get("p-desk")).toBeDefined()
    })

    it("sert prompts, ressources et templates", async () => {
        const app = createApp()

        const prompts = await rpc(app, "prompts/list")
        expect(prompts.body.result.prompts[0].name).toBe("product-brief")

        const prompt = await rpc(app, "prompts/get", {
            name: "product-brief",
            arguments: {id: "p-monitor"},
        })
        expect(prompt.body.result.messages[0].content.text).toContain("Écran 27 pouces")

        const resources = await rpc(app, "resources/list")
        expect(resources.body.result.resources[0].uri).toBe("catalog://summary")

        const summary = await rpc(app, "resources/read", {uri: "catalog://summary"})
        expect(JSON.parse(summary.body.result.contents[0].text).products).toBe(3)

        const templates = await rpc(app, "resources/templates/list")
        expect(templates.body.result.resourceTemplates[0].uriTemplate).toBe("product://{id}")

        const product = await rpc(app, "resources/read", {uri: "product://p-monitor"})
        expect(JSON.parse(product.body.result.contents[0].text).name).toBe("Écran 27 pouces")
    })

    it("expose le handshake GET du transport streamable HTTP", async () => {
        const reply = await request(createApp(), "GET", "/api/mcp")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.result.status).toBe("connected")
        expect(reply.body.result.sessionId).toBeString()
        expect(reply.headers.get("mcp-session-id")).toBeString()
    })
})

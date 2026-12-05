import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, getMcpServerMetadata, RaitonConfig} from "raiton/core"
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

function callTool(app: Application, name: string, args: unknown, headers: Record<string, string> = {}) {
    return rpc(app, "tools/call", {name, arguments: args}, headers)
}

function tool(reply: any, name: string) {
    return (reply.body.result.tools as any[]).find((entry) => entry.name === name)
}

beforeEach(() => {
    catalog().reset()
})

afterEach(() => {
    RaitonConfig.reset()
})

describe("12 — MCP", () => {
    describe("déclaration", () => {
        it("déclare un serveur MCP et ses éléments", () => {
            const metadata = getMcpServerMetadata(CatalogMcpServer.prototype)

            expect(metadata.name).toBe("catalog")
            expect(metadata.version).toBe("1.0.0")
            expect(metadata.path).toBe("/mcp")
            expect(metadata.tools.map((entry) => entry.name)).toContain("search_products")
            expect(metadata.tools.map((entry) => entry.name)).toContain("delete_product")
            expect(metadata.prompts.map((entry) => entry.name)).toContain("product-brief")
            expect(metadata.resources.map((entry) => entry.uri)).toContain("catalog://summary")
            expect(metadata.resourceTemplates.map((entry) => entry.uri)).toContain("product://{id}")
        })

        it("déclare les scopes et annotations de chaque outil", () => {
            const metadata = getMcpServerMetadata(CatalogMcpServer.prototype)

            const addStock = metadata.tools.find((entry) => entry.name === "add_stock")!
            expect(addStock.scopes).toEqual(["catalog:write"])
            expect(addStock.annotations?.idempotentHint).toBe(true)

            const deleteProduct = metadata.tools.find((entry) => entry.name === "delete_product")!
            expect(deleteProduct.annotations?.destructiveHint).toBe(true)
            expect(deleteProduct.scopes).toBeUndefined()

            const search = metadata.tools.find((entry) => entry.name === "search_products")!
            expect(search.annotations?.readOnlyHint).toBe(true)
        })
    })

    describe("négociation JSON-RPC", () => {
        it("négocie l'initialisation et déclare ses capacités", async () => {
            const reply = await rpc(createApp(), "initialize", {protocolVersion: "2024-11-05"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.result.serverInfo).toEqual({name: "catalog", version: "1.0.0"})
            expect(reply.body.result.protocolVersion).toBe("2024-11-05")
            expect(reply.body.result.capabilities).toEqual({
                tools: {listChanged: false},
                prompts: {listChanged: false},
                resources: {subscribe: false, listChanged: false},
            })
            expect(reply.body.result.instructions).toContain("search_products")
            expect(reply.headers.get("mcp-session-id")).toBeString()
        })

        it("refuse une version de protocole non supportée", async () => {
            const reply = await rpc(createApp(), "initialize", {protocolVersion: "1999-01-01"})

            expect(reply.statusCode).toBe(406)
            expect(reply.body.error.code).toBe(-32600)
            expect(reply.body.error.message).toContain("Unsupported protocol version")
        })

        it("répond à ping avec un résultat vide", async () => {
            const reply = await rpc(createApp(), "ping")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({jsonrpc: "2.0", id: 1, result: {}})
        })

        it("rejette une enveloppe JSON-RPC sans méthode", async () => {
            const reply = await request(createApp(), "POST", "/api/mcp", {jsonrpc: "2.0", id: 9})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.error).toEqual({code: -32700, message: "Invalid JSON-RPC request"})
        })

        it("traite une notification sans réponse et répond 202", async () => {
            const reply = await request(createApp(), "POST", "/api/mcp", {
                jsonrpc: "2.0",
                method: "notifications/initialized",
            })

            expect(reply.statusCode).toBe(202)
            expect(reply.body).toBe("")
            expect(reply.headers.get("mcp-session-id")).toBeString()
        })

        it("traite un lot et renvoie une réponse par requête, dans l'ordre", async () => {
            const reply = await request(createApp(), "POST", "/api/mcp", [
                {jsonrpc: "2.0", id: 10, method: "ping"},
                {jsonrpc: "2.0", id: 11, method: "tools/list"},
            ])

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toHaveLength(2)
            expect(reply.body[0]).toEqual({jsonrpc: "2.0", id: 10, result: {}})
            expect(reply.body[1].id).toBe(11)
            expect(reply.body[1].result.tools).toHaveLength(3)
        })
    })

    describe("outils", () => {
        it("liste les outils exposés et masque les outils destructifs", async () => {
            const reply = await rpc(createApp(), "tools/list")

            expect(reply.statusCode).toBe(200)
            const tools = reply.body.result.tools as any[]

            // Decorator order is preserved and `delete_product` is hidden.
            expect(tools.map((entry) => entry.name)).toEqual([
                "search_products",
                "get_product",
                "add_stock",
            ])
            expect(tools.every((entry) => typeof entry.description === "string")).toBe(true)
            expect(tool(reply, "search_products").annotations.readOnlyHint).toBe(true)
            expect(tool(reply, "add_stock").annotations.idempotentHint).toBe(true)
        })

        it("publie les schémas d'entrée TypeBox des outils", async () => {
            const reply = await rpc(createApp(), "tools/list")

            const search = tool(reply, "search_products").inputSchema
            expect(search.type).toBe("object")
            expect(search.properties.query).toMatchObject({type: "string", minLength: 1, maxLength: 80})
            expect(search.properties.limit).toMatchObject({type: "integer", minimum: 1, maximum: 20})
            expect(search.required).toEqual(["query"])

            const addStock = tool(reply, "add_stock").inputSchema
            expect(addStock.properties.amount).toMatchObject({type: "number", exclusiveMinimum: 0})
            expect(addStock.required).toEqual(["id", "amount"])
        })

        it("appelle un outil et renvoie du contenu structuré", async () => {
            const reply = await callTool(createApp(), "search_products", {query: "clavier", limit: 3})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.result.isError).toBe(false)
            expect(reply.body.result.structuredContent).toEqual({
                items: [{id: "p-keyboard", name: "Clavier mécanique", price: 129.9, stock: 12}],
                count: 1,
            })
            expect(reply.body.result.content).toHaveLength(1)
            expect(reply.body.result.content[0].type).toBe("text")
            expect(JSON.parse(reply.body.result.content[0].text)).toEqual(reply.body.result.structuredContent)
        })

        it("recherche sans tenir compte de la casse et trie par nom", async () => {
            const app = createApp()

            const all = await callTool(app, "search_products", {query: "  "})
            expect(all.body.result.structuredContent.items.map((item: any) => item.name)).toEqual([
                "Bureau assis-debout",
                "Clavier mécanique",
                "Écran 27 pouces",
            ])

            const upper = await callTool(app, "search_products", {query: "CLAVIER"})
            expect(upper.body.result.structuredContent.items.map((item: any) => item.id)).toEqual(["p-keyboard"])

            const byId = await callTool(app, "search_products", {query: "p-mon"})
            expect(byId.body.result.structuredContent.items.map((item: any) => item.id)).toEqual(["p-monitor"])
        })

        it("applique une limite de pagination sans dépasser le maximum", async () => {
            const app = createApp()

            const unbounded = await callTool(app, "search_products", {query: "e"})
            expect(unbounded.body.result.isError).toBe(false)
            expect(unbounded.body.result.structuredContent.count).toBe(3)

            const single = await callTool(app, "search_products", {query: "e", limit: 1})
            expect(single.body.result.structuredContent.items).toHaveLength(1)
            expect(single.body.result.structuredContent.count).toBe(1)

            // `limit` reste optionnel : aucun défaut n'est publié dans le schéma.
            const listed = await rpc(app, "tools/list")
            expect(tool(listed, "search_products").inputSchema.properties.limit.default).toBeUndefined()
        })

        it("valide les bornes numériques du schéma avant le handler", async () => {
            const app = createApp()

            const tooMany = await callTool(app, "search_products", {query: "a", limit: 21})
            expect(tooMany.body.result.isError).toBe(true)
            expect(tooMany.body.result.structuredContent.code).toBe("MCP_INVALID_ARGUMENTS")
            expect(tooMany.body.result.structuredContent.details[0].path).toBe("limit")
            expect(tooMany.body.result.structuredContent.schema.properties.limit.maximum).toBe(20)

            const zero = await callTool(app, "search_products", {query: "a", limit: 0})
            expect(zero.body.result.structuredContent.code).toBe("MCP_INVALID_ARGUMENTS")
            expect(zero.body.result.structuredContent.details[0].path).toBe("limit")
        })

        it("valide les arguments requis d'un outil", async () => {
            const reply = await callTool(createApp(), "search_products", {})

            expect(reply.body.result.isError).toBe(true)
            expect(reply.body.result.structuredContent.code).toBe("MCP_INVALID_ARGUMENTS")
            expect(reply.body.result.structuredContent.details[0].path).toBe("query")
            expect(reply.body.result.structuredContent.message).toBe("Invalid arguments for tool: search_products")
        })

        it("retourne un produit exact et signale un identifiant inconnu", async () => {
            const app = createApp()

            const found = await callTool(app, "get_product", {id: "p-desk"})
            expect(found.body.result.isError).toBe(false)
            expect(found.body.result.structuredContent).toEqual({
                id: "p-desk",
                name: "Bureau assis-debout",
                price: 599,
                stock: 2,
            })

            const missing = await callTool(app, "get_product", {id: "ghost"})
            expect(missing.body.result.isError).toBe(true)
            expect(missing.body.result.content[0].text).toBe("Error: Produit introuvable : ghost")
            expect(missing.body.result.structuredContent).toBeUndefined()
        })

        it("applique les scopes et autorise l'appel avec le bon en-tête", async () => {
            const app = createApp()

            const forbidden = await callTool(app, "add_stock", {id: "p-keyboard", amount: 3})
            expect(forbidden.body.result.isError).toBe(true)
            expect(forbidden.body.result.structuredContent).toMatchObject({
                error: true,
                code: "MCP_FORBIDDEN",
                details: {required: ["catalog:write"]},
            })
            expect(catalog().get("p-keyboard")?.stock).toBe(12)

            const allowed = await callTool(
                app,
                "add_stock",
                {id: "p-keyboard", amount: 3},
                {"x-mcp-scopes": "catalog:write", "x-mcp-actor": "test-agent"},
            )

            expect(allowed.body.result.isError).toBe(false)
            expect(allowed.body.result.structuredContent.stock).toBe(15)
            expect(catalog().get("p-keyboard")?.stock).toBe(15)
        })

        it("refuse un montant non strictement positif sans modifier le stock", async () => {
            const reply = await callTool(
                createApp(),
                "add_stock",
                {id: "p-keyboard", amount: -5},
                {"x-mcp-scopes": "catalog:write"},
            )

            expect(reply.body.result.isError).toBe(true)
            expect(reply.body.result.structuredContent.code).toBe("MCP_INVALID_ARGUMENTS")
            expect(reply.body.result.structuredContent.details[0].path).toBe("amount")
            expect(catalog().get("p-keyboard")?.stock).toBe(12)
        })

        it("ne peut pas appeler un outil destructif masqué", async () => {
            const reply = await callTool(
                createApp(),
                "delete_product",
                {id: "p-desk"},
                {"x-mcp-scopes": "catalog:write"},
            )

            expect(reply.body.error.code).toBe(-32601)
            expect(reply.body.error.message).toContain("delete_product")
            expect(catalog().get("p-desk")).toBeDefined()
        })

        it("expose l'outil destructif lorsque la configuration l'autorise", async () => {
            RaitonConfig.current.set("mcp", {exposeDestructive: true} as any)
            const app = createApp()

            const listed = await rpc(app, "tools/list")
            expect((listed.body.result.tools as any[]).map((entry) => entry.name)).toContain("delete_product")

            const deleted = await callTool(app, "delete_product", {id: "p-desk"})
            expect(deleted.body.result.isError).toBe(false)
            expect(deleted.body.result.structuredContent).toEqual({deleted: true, id: "p-desk"})
            expect(catalog().get("p-desk")).toBeUndefined()
        })

        it("refuse un outil inconnu et un appel sans nom", async () => {
            const app = createApp()

            const unknown = await callTool(app, "archive_catalog", {})
            expect(unknown.body.error.code).toBe(-32601)
            expect(unknown.body.error.message).toBe("Tool not found: archive_catalog")

            const unnamed = await rpc(app, "tools/call", {arguments: {}})
            expect(unnamed.body.error).toEqual({code: -32602, message: "Tool name required"})
        })
    })

    describe("prompts et ressources", () => {
        it("sert le prompt produit avec ses arguments déclarés", async () => {
            const app = createApp()

            const prompts = await rpc(app, "prompts/list")
            expect(prompts.body.result.prompts).toEqual([{
                name: "product-brief",
                description: "Prépare un brief produit pour un agent",
                arguments: [{name: "id", description: "Identifiant produit", required: true}],
            }])

            const prompt = await rpc(app, "prompts/get", {
                name: "product-brief",
                arguments: {id: "p-monitor"},
            })
            expect(prompt.body.result.messages).toHaveLength(1)
            expect(prompt.body.result.messages[0].role).toBe("user")
            expect(prompt.body.result.messages[0].content.text).toContain("Écran 27 pouces")
            expect(prompt.body.result.messages[0].content.text).toContain("Prix : 349 €")
        })

        it("signale un prompt inconnu", async () => {
            const reply = await rpc(createApp(), "prompts/get", {name: "missing", arguments: {}})

            expect(reply.body.error.code).toBe(-32601)
            expect(reply.body.error.message).toBe("Prompt not found: missing")
        })

        it("expose le résumé du catalogue avec des chiffres exacts", async () => {
            const app = createApp()

            const resources = await rpc(app, "resources/list")
            expect(resources.body.result.resources).toEqual([{
                uri: "catalog://summary",
                name: "Résumé du catalogue",
                description: "Nombre de produits, unités et valeur du stock",
                mimeType: "application/json",
            }])

            const summary = await rpc(app, "resources/read", {uri: "catalog://summary"})
            expect(JSON.parse(summary.body.result.contents[0].text)).toEqual({
                products: 3,
                units: 18,
                value: 4152.8,
            })
            expect(summary.body.result.contents[0].mimeType).toBe("application/json")
        })

        it("résout un template de ressource et signale un identifiant inconnu", async () => {
            const app = createApp()

            const templates = await rpc(app, "resources/templates/list")
            expect(templates.body.result.resourceTemplates[0].uriTemplate).toBe("product://{id}")

            const product = await rpc(app, "resources/read", {uri: "product://p-monitor"})
            expect(JSON.parse(product.body.result.contents[0].text).name).toBe("Écran 27 pouces")

            const unknown = await rpc(app, "resources/read", {uri: "product://ghost"})
            expect(JSON.parse(unknown.body.result.contents[0].text)).toEqual({id: "ghost", error: "not found"})
        })

        it("signale une ressource inconnue ou une URI absente", async () => {
            const app = createApp()

            const unknown = await rpc(app, "resources/read", {uri: "catalog://nope"})
            expect(unknown.body.error.code).toBe(-32601)
            expect(unknown.body.error.message).toBe("Resource not found: catalog://nope")

            const missing = await rpc(app, "resources/read", {})
            expect(missing.body.error).toEqual({code: -32602, message: "Resource URI required"})
        })
    })

    describe("transport streamable HTTP", () => {
        it("expose le handshake GET et réutilise la session fournie", async () => {
            const app = createApp()

            const anonymous = await request(app, "GET", "/api/mcp")
            expect(anonymous.statusCode).toBe(200)
            expect(anonymous.body.result.status).toBe("connected")
            expect(anonymous.body.result.sessionId).toBeString()
            expect(anonymous.headers.get("mcp-session-id")).toBeString()

            const existing = await request(app, "GET", "/api/mcp", undefined, {"mcp-session-id": "session-42"})
            expect(existing.body.result.sessionId).toBe("session-42")
            expect(existing.headers.get("mcp-session-id")).toBe("session-42")
        })
    })
})

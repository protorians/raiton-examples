import {
    Inject,
    McpArg,
    McpPrompt,
    McpResource,
    McpResourceTemplate,
    McpServer,
    McpTool,
} from "raiton/framework"
import {t} from "raiton/contracts"
import {CatalogService, SEARCH_MAX_LIMIT} from "../catalog/catalog.service.ts"

/**
 * Schémas d'entrée publiés dans `tools/list`.
 *
 * Quand un outil déclare `inputSchema`, ce contrat devient la source de vérité :
 * il est publié tel quel et les arguments sont validés contre lui **avant**
 * l'exécution du handler (`MCP_INVALID_ARGUMENTS`). Les `@McpArg` restent
 * nécessaires pour l'ordre positionnel et la coercition des valeurs.
 */
const searchProductsInput = t.object({
    query: t.string({minLength: 1, maxLength: 80, description: "Terme de recherche"}),
    limit: t.optional(t.integer({
        minimum: 1,
        maximum: SEARCH_MAX_LIMIT,
        description: "Nombre maximum de résultats (1 à 20)",
    })),
}, {title: "SearchProductsInput"})

const addStockInput = t.object({
    id: t.string({minLength: 1, description: "Identifiant produit"}),
    amount: t.number({exclusiveMinimum: 0, description: "Quantité strictement positive"}),
}, {title: "AddStockInput"})

/**
 * Serveur MCP exposé en Streamable HTTP sur `POST /api/mcp`.
 *
 * Le scanner découvre `*.mcp.ts` et ajoute automatiquement les routes POST et
 * GET. En test, `mcpPlugin({path: "/mcp"})` monte le même endpoint.
 *
 * Les outils destructifs sont masqués par défaut : `delete_product` n'apparaît
 * dans `tools/list` que si `mcp.exposeDestructive` est activé.
 */
@McpServer({
    name: "catalog",
    version: "1.0.0",
    path: "/mcp",
    description: "Catalogue produits de démonstration",
    instructions: "Utilisez search_products pour trouver un produit, puis get_product pour le détail.",
})
export class CatalogMcpServer {
    constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {
    }

    @McpTool({
        name: "search_products",
        description: "Recherche des produits par nom ou identifiant",
        inputSchema: searchProductsInput,
        annotations: {readOnlyHint: true},
    })
    searchProducts(
        @McpArg({name: "query", description: "Terme de recherche", metatype: String, required: true}) query: string,
        @McpArg({name: "limit", description: "Nombre maximum de résultats", metatype: Number}) limit?: number,
    ) {
        const items = this.catalog.search(query, limit ?? 5)
        return {items, count: items.length}
    }

    @McpTool({
        name: "get_product",
        description: "Retourne le détail d'un produit",
        annotations: {readOnlyHint: true},
    })
    getProduct(
        @McpArg({name: "id", description: "Identifiant produit", metatype: String, required: true}) id: string,
    ) {
        const product = this.catalog.get(id)
        if (!product) throw new Error(`Produit introuvable : ${id}`)
        return product
    }

    @McpTool({
        name: "add_stock",
        description: "Ajoute du stock à un produit (scope catalog:write)",
        inputSchema: addStockInput,
        scopes: ["catalog:write"],
        annotations: {idempotentHint: true},
    })
    addStock(
        @McpArg({name: "id", description: "Identifiant produit", metatype: String, required: true}) id: string,
        @McpArg({name: "amount", description: "Quantité à ajouter", metatype: Number, required: true}) amount: number,
    ) {
        return this.catalog.addStock(id, amount)
    }

    @McpTool({
        name: "delete_product",
        description: "Supprime un produit (destructif, masqué par défaut)",
        annotations: {destructiveHint: true},
    })
    deleteProduct(
        @McpArg({name: "id", description: "Identifiant produit", metatype: String, required: true}) id: string,
    ) {
        return {deleted: this.catalog.remove(id), id}
    }

    @McpPrompt({
        name: "product-brief",
        description: "Prépare un brief produit pour un agent",
    })
    productBrief(
        @McpArg({name: "id", description: "Identifiant produit", metatype: String, required: true}) id: string,
    ): string {
        const product = this.catalog.get(id)
        if (!product) return `Produit introuvable : ${id}`
        return [
            `Décris le produit ${product.name} (${product.id}).`,
            `Prix : ${product.price} €. Stock : ${product.stock}.`,
            "Propose un argumentaire court et deux cas d'usage.",
        ].join("\n")
    }

    @McpResource({
        uri: "catalog://summary",
        name: "Résumé du catalogue",
        description: "Nombre de produits, unités et valeur du stock",
        mimeType: "application/json",
    })
    summary() {
        return this.catalog.summary()
    }

    @McpResourceTemplate({
        uriTemplate: "product://{id}",
        name: "Produit par identifiant",
        description: "Lecture d'un produit via son identifiant",
        mimeType: "application/json",
    })
    productResource(input: {id?: string} = {}) {
        const id = input.id ?? ""
        return this.catalog.get(id) ?? {id, error: "not found"}
    }
}

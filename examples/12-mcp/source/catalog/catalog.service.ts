import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Product} from "./product.types.ts"

/** Upper bound applied to `search` so a tool call can never dump the whole catalog. */
export const SEARCH_MAX_LIMIT = 20
/** Default page size when the caller does not provide `limit`. */
export const SEARCH_DEFAULT_LIMIT = 5

/**
 * Logique métier exposée aux outils MCP. Le serveur MCP ne fait que traduire
 * JSON-RPC vers ces méthodes ; les contrôleurs HTTP pourraient réutiliser le
 * même service.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class CatalogService {
    private readonly products = new Map<string, Product>()

    constructor() {
        this.reset()
    }

    /**
     * Case-insensitive search on name and id. An empty query lists everything.
     * Results are sorted by name and the page size is clamped to
     * `[1, SEARCH_MAX_LIMIT]`, so a `limit` of `0` still returns one product.
     */
    search(query: string, limit = SEARCH_DEFAULT_LIMIT): Product[] {
        const needle = query.trim().toLowerCase()
        return [...this.products.values()]
            .filter((product) =>
                needle.length === 0
                || product.name.toLowerCase().includes(needle)
                || product.id.toLowerCase().includes(needle),
            )
            .sort((left, right) => left.name.localeCompare(right.name))
            .slice(0, Math.min(SEARCH_MAX_LIMIT, Math.max(1, Math.trunc(limit))))
    }

    get(id: string): Product | undefined {
        return this.products.get(id)
    }

    /** Adds `amount` units. Stock never goes below zero; the amount must be positive. */
    addStock(id: string, amount: number): Product {
        const product = this.products.get(id)
        if (!product) throw new Error(`Produit introuvable : ${id}`)
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error(`Quantité invalide : ${amount}`)
        }
        product.stock = Math.max(0, product.stock + Math.trunc(amount))
        return product
    }

    remove(id: string): boolean {
        return this.products.delete(id)
    }

    summary() {
        const products = [...this.products.values()]
        return {
            products: products.length,
            units: products.reduce((total, product) => total + product.stock, 0),
            value: Math.round(
                products.reduce((total, product) => total + product.stock * product.price, 0) * 100,
            ) / 100,
        }
    }

    reset(): void {
        this.products.clear()
        this.products.set("p-keyboard", {id: "p-keyboard", name: "Clavier mécanique", price: 129.9, stock: 12})
        this.products.set("p-monitor", {id: "p-monitor", name: "Écran 27 pouces", price: 349, stock: 4})
        this.products.set("p-desk", {id: "p-desk", name: "Bureau assis-debout", price: 599, stock: 2})
    }
}

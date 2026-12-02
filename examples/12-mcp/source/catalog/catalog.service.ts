import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Product} from "./product.types.ts"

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

    search(query: string, limit = 5): Product[] {
        const needle = query.trim().toLowerCase()
        return [...this.products.values()]
            .filter((product) =>
                needle.length === 0
                || product.name.toLowerCase().includes(needle)
                || product.id.toLowerCase().includes(needle),
            )
            .sort((left, right) => left.name.localeCompare(right.name))
            .slice(0, Math.max(1, limit))
    }

    get(id: string): Product | undefined {
        return this.products.get(id)
    }

    addStock(id: string, amount: number): Product {
        const product = this.products.get(id)
        if (!product) throw new Error(`Produit introuvable : ${id}`)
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

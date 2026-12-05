import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

export interface Order {
    id: string
    status: "pending" | "shipped" | "delivered" | "unknown"
    carrier?: string
}

/**
 * Source de vérité de l'outil : l'agent ne connaît pas les données, il appelle
 * le service injecté.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class OrdersService {
    private readonly orders = new Map<string, Order>([
        ["order_42", {id: "order_42", status: "shipped", carrier: "Colissimo"}],
        ["order_43", {id: "order_43", status: "delivered", carrier: "Chronopost"}],
    ])

    find(id: string): Order {
        return this.orders.get(id) ?? {id, status: "unknown"}
    }
}

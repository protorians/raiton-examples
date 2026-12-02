import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {CreateTicketPayload, Ticket} from "./ticket.contracts.ts"

/**
 * État d'écriture partagé par les handlers de commande et de requête. Le
 * contrôleur ne touche jamais cette Map : il passe uniquement par les bus.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class TicketRepository {
    private readonly tickets = new Map<string, Ticket>()

    create(input: CreateTicketPayload): Ticket {
        const ticket: Ticket = {
            id: crypto.randomUUID(),
            title: input.title,
            priority: input.priority ?? "normal",
            status: "open",
            createdAt: new Date().toISOString(),
        }

        this.tickets.set(ticket.id, ticket)
        return ticket
    }

    assign(ticket: Ticket, assignee: string): Ticket {
        const updated: Ticket = {...ticket, assignee, status: "assigned"}
        this.tickets.set(updated.id, updated)
        return updated
    }

    close(ticket: Ticket): Ticket {
        const updated: Ticket = {...ticket, status: "closed"}
        this.tickets.set(updated.id, updated)
        return updated
    }

    find(id: string): Ticket | undefined {
        return this.tickets.get(id)
    }

    list(status?: Ticket["status"]): Ticket[] {
        return [...this.tickets.values()]
            .filter((ticket) => !status || ticket.status === status)
            .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    }

    clear(): void {
        this.tickets.clear()
    }
}

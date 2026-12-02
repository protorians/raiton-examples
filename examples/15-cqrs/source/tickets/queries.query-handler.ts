import {Inject} from "raiton/framework"
import {QueryHandler} from "raiton/cqrs"
import {CqrsError} from "raiton/core"
import type {CqrsQuery} from "raiton/types"
import {
    GetTicket,
    ListTickets,
    type GetTicketPayload,
    type ListTicketsPayload,
} from "../tickets/ticket.contracts.ts"
import {TicketRepository} from "../tickets/ticket.repository.ts"

@QueryHandler(GetTicket)
export class GetTicketHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(query: CqrsQuery<GetTicketPayload>) {
        const ticket = this.tickets.find(query.payload.id)
        if (!ticket) {
            throw new CqrsError("TICKET_NOT_FOUND", `Ticket introuvable : ${query.payload.id}`, 404, {
                id: query.payload.id,
            })
        }
        return ticket
    }
}

@QueryHandler(ListTickets)
export class ListTicketsHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(query: CqrsQuery<ListTicketsPayload>) {
        return this.tickets.list(query.payload.status)
    }
}

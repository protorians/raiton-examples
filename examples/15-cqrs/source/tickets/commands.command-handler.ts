import {Inject} from "raiton/framework"
import {CommandHandler} from "raiton/cqrs"
import {CqrsError} from "raiton/core"
import type {CqrsCommand} from "raiton/types"
import {
    AssignTicket,
    CloseTicket,
    CreateTicket,
    type AssignTicketPayload,
    type CloseTicketPayload,
    type CreateTicketPayload,
} from "../tickets/ticket.contracts.ts"
import {TicketRepository} from "../tickets/ticket.repository.ts"

function requireTicket(tickets: TicketRepository, id: string) {
    const ticket = tickets.find(id)
    if (!ticket) {
        throw new CqrsError("TICKET_NOT_FOUND", `Ticket introuvable : ${id}`, 404, {id})
    }
    return ticket
}

@CommandHandler(CreateTicket)
export class CreateTicketHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(command: CqrsCommand<CreateTicketPayload>) {
        return this.tickets.create(command.payload)
    }
}

@CommandHandler(AssignTicket, {idempotent: true})
export class AssignTicketHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(command: CqrsCommand<AssignTicketPayload>) {
        const ticket = requireTicket(this.tickets, command.payload.id)
        return this.tickets.assign(ticket, command.payload.assignee)
    }
}

@CommandHandler(CloseTicket)
export class CloseTicketHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(command: CqrsCommand<CloseTicketPayload>) {
        const ticket = requireTicket(this.tickets, command.payload.id)
        return this.tickets.close(ticket)
    }
}

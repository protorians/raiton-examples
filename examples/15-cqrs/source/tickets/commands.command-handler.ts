import {Inject} from "raiton/framework"
import {CommandHandler} from "raiton/cqrs"
import {CqrsError} from "raiton/core"
import type {CqrsCommand} from "raiton/types"
import {
    AssignTicket,
    CloseTicket,
    CreateTicket,
    ReopenTicket,
    type AssignTicketPayload,
    type CloseTicketPayload,
    type CreateTicketPayload,
    type ReopenTicketPayload,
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

    /**
     * La fermeture est un état terminal pour l'assignation : un ticket fermé
     * doit d'abord être réouvert (`tickets.reopen`) avant de changer
     * d'assigné. Sans cette garde, une assignation ferait silencieusement
     * repasser le ticket de `closed` à `assigned`.
     */
    handle(command: CqrsCommand<AssignTicketPayload>) {
        const ticket = requireTicket(this.tickets, command.payload.id)
        if (ticket.status === "closed") {
            throw new CqrsError(
                "TICKET_NOT_ASSIGNABLE",
                `Le ticket ${ticket.id} est fermé`,
                409,
                {id: ticket.id, status: ticket.status},
            )
        }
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

/**
 * Reopening is a guarded state transition: only a `closed` ticket can go back
 * to `open`, otherwise the command fails with `TICKET_NOT_REOPENABLE` (409)
 * instead of silently no-op'ing.
 */
@CommandHandler(ReopenTicket)
export class ReopenTicketHandler {
    constructor(@Inject(TicketRepository) private readonly tickets: TicketRepository) {
    }

    handle(command: CqrsCommand<ReopenTicketPayload>) {
        const ticket = requireTicket(this.tickets, command.payload.id)
        if (ticket.status !== "closed") {
            throw new CqrsError(
                "TICKET_NOT_REOPENABLE",
                `Le ticket ${ticket.id} n'est pas fermé (${ticket.status})`,
                409,
                {id: ticket.id, status: ticket.status},
            )
        }
        return this.tickets.reopen(ticket)
    }
}

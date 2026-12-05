import {defineCommand, defineQuery, t, type Infer} from "raiton/contracts"

export const prioritySchema = t.union([
    t.literal("low"),
    t.literal("normal"),
    t.literal("high"),
])

export const statusSchema = t.union([
    t.literal("open"),
    t.literal("assigned"),
    t.literal("closed"),
])

export const ticketSchema = t.object({
    id: t.string({format: "uuid"}),
    title: t.string({minLength: 2, maxLength: 120}),
    priority: prioritySchema,
    status: statusSchema,
    assignee: t.optional(t.string({minLength: 2})),
    createdAt: t.string(),
}, {title: "Ticket"})

export const createTicketPayload = t.object({
    title: t.string({minLength: 2, maxLength: 120}),
    priority: t.optional(prioritySchema),
})

export const assignTicketPayload = t.object({
    id: t.string({format: "uuid"}),
    assignee: t.string({minLength: 2, maxLength: 80}),
})

export const closeTicketPayload = t.object({
    id: t.string({format: "uuid"}),
})

export const reopenTicketPayload = t.object({
    id: t.string({format: "uuid"}),
})

export const ticketStatsSchema = t.object({
    total: t.integer({minimum: 0}),
    open: t.integer({minimum: 0}),
    assigned: t.integer({minimum: 0}),
    closed: t.integer({minimum: 0}),
    highPriority: t.integer({minimum: 0}),
}, {title: "TicketStats"})

export const getTicketPayload = t.object({
    id: t.string({format: "uuid"}),
})

export const listTicketsPayload = t.object({
    status: t.optional(statusSchema),
})

export type Ticket = Infer<typeof ticketSchema>
export type CreateTicketPayload = Infer<typeof createTicketPayload>
export type AssignTicketPayload = Infer<typeof assignTicketPayload>
export type CloseTicketPayload = Infer<typeof closeTicketPayload>
export type ReopenTicketPayload = Infer<typeof reopenTicketPayload>
export type GetTicketPayload = Infer<typeof getTicketPayload>
export type ListTicketsPayload = Infer<typeof listTicketsPayload>
export type TicketStats = Infer<typeof ticketStatsSchema>

/** Une commande a exactement un handler. */
export const CreateTicket = defineCommand({
    name: "tickets.create",
    version: 1,
    description: "Crée un ticket",
    payload: createTicketPayload,
    result: ticketSchema,
})

export const AssignTicket = defineCommand({
    name: "tickets.assign",
    version: 1,
    description: "Assigne un ticket à un membre",
    payload: assignTicketPayload,
    result: ticketSchema,
})

export const CloseTicket = defineCommand({
    name: "tickets.close",
    version: 1,
    description: "Ferme un ticket",
    payload: closeTicketPayload,
    result: ticketSchema,
})

/**
 * Reopening is the inverse of closing: only a closed ticket can be reopened,
 * and the assignee is dropped so the ticket returns to its initial state.
 */
export const ReopenTicket = defineCommand({
    name: "tickets.reopen",
    version: 1,
    description: "Réouvre un ticket fermé",
    payload: reopenTicketPayload,
    result: ticketSchema,
})

/** Une requête a exactement un handler et ne modifie pas l'état. */
export const GetTicket = defineQuery({
    name: "tickets.get",
    version: 1,
    description: "Lit un ticket",
    payload: getTicketPayload,
    result: ticketSchema,
})

export const ListTickets = defineQuery({
    name: "tickets.list",
    version: 1,
    description: "Liste les tickets, avec filtre de statut",
    payload: listTicketsPayload,
    result: t.array(ticketSchema),
})

export const GetTicketStats = defineQuery({
    name: "tickets.stats",
    version: 1,
    description: "Agrège les tickets par statut et par priorité",
    payload: t.object({}),
    result: ticketStatsSchema,
})

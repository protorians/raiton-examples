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
export type GetTicketPayload = Infer<typeof getTicketPayload>
export type ListTicketsPayload = Infer<typeof listTicketsPayload>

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

import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Post,
    Query,
} from "raiton/framework"
import {CommandBus, CqrsError, QueryBus} from "raiton/core"
import {
    AssignTicket,
    CloseTicket,
    CreateTicket,
    GetTicket,
    GetTicketStats,
    ListTickets,
    ReopenTicket,
    type CreateTicketPayload,
    type Ticket,
    type TicketStats,
} from "../tickets/ticket.contracts.ts"

async function translate<T>(action: () => Promise<T>): Promise<T> {
    try {
        return await action()
    } catch (error) {
        if (error instanceof CqrsError) {
            throw new HttpException(error.message, error.statusCode as HttpStatus, error.code)
        }
        throw error
    }
}

@Controllable("/tickets")
export class TicketsController {
    /**
     * When the body carries an `idempotencyKey`, it is forwarded to the bus:
     * the pipeline rejects a replay with `CQRS_IDEMPOTENCY_CONFLICT` (409)
     * instead of creating a second ticket.
     */
    @Post("/")
    async create(@Body() input: Partial<CreateTicketPayload> & {idempotencyKey?: string} = {}) {
        const payload: CreateTicketPayload = {
            title: String(input.title ?? ""),
            ...(input.priority ? {priority: input.priority} : {}),
        }
        const idempotencyKey = String(input.idempotencyKey ?? "").trim()

        const ticket = await translate(() => CommandBus.current.execute<Ticket>(
            CreateTicket,
            payload,
            idempotencyKey ? {idempotencyKey} : {},
        ))
        return {statusCode: HttpStatus.CREATED, data: ticket}
    }

    @Get("/")
    async list(@Query("status") status?: Ticket["status"]) {
        const tickets = await translate(() => QueryBus.current.execute<Ticket[]>(
            ListTickets,
            status ? {status} : {},
        ))
        return {tickets}
    }

    /**
     * Declared before `GET /:id` so the static segment wins over the parameter.
     * The aggregate is read through the query bus like any other read.
     */
    @Get("/stats")
    stats() {
        return translate(() => QueryBus.current.execute<TicketStats>(GetTicketStats, {}))
    }

    @Get("/:id")
    getOne(@Param("id") id: string) {
        return translate(() => QueryBus.current.execute<Ticket>(GetTicket, {id}))
    }

    @Post("/:id/assign")
    assign(@Param("id") id: string, @Body() input: {assignee?: string} = {}) {
        return translate(() => CommandBus.current.execute<Ticket>(AssignTicket, {
            id,
            assignee: String(input.assignee ?? ""),
        }))
    }

    @Post("/:id/close")
    close(@Param("id") id: string) {
        return translate(() => CommandBus.current.execute<Ticket>(CloseTicket, {id}))
    }

    @Post("/:id/reopen")
    reopen(@Param("id") id: string) {
        return translate(() => CommandBus.current.execute<Ticket>(ReopenTicket, {id}))
    }
}

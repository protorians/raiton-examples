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
    ListTickets,
    type CreateTicketPayload,
    type Ticket,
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
    @Post("/")
    async create(@Body() input: Partial<CreateTicketPayload> = {}) {
        const payload: CreateTicketPayload = {
            title: String(input.title ?? ""),
            ...(input.priority ? {priority: input.priority} : {}),
        }

        const ticket = await translate(() => CommandBus.current.execute<Ticket>(CreateTicket, payload))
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
}

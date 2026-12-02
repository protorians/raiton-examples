import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Post,
} from "raiton/framework"
import {
    CommandBus,
    executeCqrsAsync,
    getCqrsAsyncResult,
} from "raiton/core"
import {
    CreateTicket,
    type CreateTicketPayload,
    type Ticket,
} from "../tickets/ticket.contracts.ts"

/**
 * Variante asynchrone : la route renvoie immédiatement un reçu `queued`,
 * puis l'état est consultable jusqu'à `completed` ou `failed`.
 */
@Controllable("/ticket-jobs")
export class TicketJobsController {
    @Post("/")
    async create(@Body() input: Partial<CreateTicketPayload> = {}) {
        const message = CreateTicket.create({
            title: String(input.title ?? ""),
            ...(input.priority ? {priority: input.priority} : {}),
        })

        const receipt = await executeCqrsAsync<Ticket>(CommandBus.current, message)

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: receipt,
        }
    }

    @Get("/:id")
    async get(@Param("id") id: string) {
        const receipt = await getCqrsAsyncResult<Ticket>(id)
        if (!receipt) {
            throw new HttpException("Reçu introuvable", HttpStatus.NOT_FOUND, "CQRS_RECEIPT_NOT_FOUND")
        }
        return receipt
    }
}

import {
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
} from "raiton/framework"
import {ChatService} from "../chat/chat.service.ts"

/**
 * Routes HTTP de lecture. Le contrôleur partage le singleton `ChatService`
 * avec les sockets : un message reçu en WebSocket est immédiatement visible
 * ici, sans base ni cache intermédiaire.
 */
@Controllable("/chat")
export class ChatController {
    constructor(@Inject(ChatService) private readonly chat: ChatService) {
    }

    @Get("/rooms")
    rooms() {
        return {rooms: this.chat.roomNames()}
    }

    @Get("/rooms/:room")
    history(@Param("room") room: string) {
        return {
            room,
            messages: this.chat.history(room),
        }
    }

    /**
     * `GET /api/chat/rooms/:room/messages/:id`
     *
     * A snapshot of a single message is handy for permalinks. The two params
     * are independent: an id can exist in another room, so the room is part of
     * the lookup key and a miss is a stable `404`.
     */
    @Get("/rooms/:room/messages/:id")
    message(@Param("room") room: string, @Param("id") id: string) {
        const message = this.chat.find(room, id)
        if (!message) {
            throw new HttpException(
                `Message introuvable : ${id}`,
                HttpStatus.NOT_FOUND,
                "CHAT_MESSAGE_NOT_FOUND",
            )
        }
        return message
    }

    @Get("/stats")
    stats() {
        return this.chat.stats()
    }
}

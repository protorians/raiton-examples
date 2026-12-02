import {Controllable, Get, Inject, Param} from "raiton/framework"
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

    @Get("/stats")
    stats() {
        return this.chat.stats()
    }
}

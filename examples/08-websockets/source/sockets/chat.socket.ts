import {
    HttpStatus,
    Inject,
    OnSocketConnect,
    OnSocketDisconnect,
    OnSocketEvent,
    OnSocketMessage,
    RaitonResponses,
    Socket,
} from "raiton/framework"
import {ChatService} from "../chat/chat.service.ts"
import type {JoinRoomInput, RoomInput, SendMessageInput} from "../chat/chat.types.ts"

/**
 * Namespace `/chat`, joignable via `ws://host/api/chat` (préfixe applicatif)
 * ou `ws://host/chat`. Le runtime crée **une instance par connexion** : la
 * liste `joinedRooms` est donc propre à chaque client, tandis que l'historique
 * vit dans le singleton `ChatService`.
 */
@Socket("/chat")
export class ChatSocket {
    private readonly joinedRooms = new Set<string>()
    private connectedAt?: string

    constructor(@Inject(ChatService) private readonly chat: ChatService) {
    }

    @OnSocketConnect()
    connect(): void {
        this.connectedAt = new Date().toISOString()
        this.chat.connectionOpened()
    }

    @OnSocketDisconnect()
    disconnect(): void {
        this.chat.connectionClosed()
        this.joinedRooms.clear()
    }

    /**
     * Handler de type `message`. Il reçoit aussi les trames sans champ
     * `event` : le client peut envoyer `"ping"` ou `{"event":"ping"}`.
     */
    @OnSocketMessage("ping")
    ping(payload?: {echo?: string} | string) {
        const echo = typeof payload === "string" ? payload : payload?.echo ?? null

        return RaitonResponses("pong", {
            echo,
            connectedAt: this.connectedAt ?? null,
            rooms: [...this.joinedRooms],
            stats: this.chat.stats(),
        }, HttpStatus.OK)
    }

    @OnSocketEvent("join")
    join(payload: JoinRoomInput = {}) {
        const room = readText(payload.room)
        const author = readText(payload.author)

        if (!room) return RaitonResponses("room is required", null, HttpStatus.BAD_REQUEST)
        if (!author) return RaitonResponses("author is required", null, HttpStatus.BAD_REQUEST)

        this.joinedRooms.add(room)

        return RaitonResponses(`Joined ${room}`, {
            room,
            author,
            rooms: [...this.joinedRooms],
            history: this.chat.join(room),
        }, HttpStatus.OK)
    }

    @OnSocketEvent("message")
    message(payload: SendMessageInput = {}) {
        const room = readText(payload.room)
        const author = readText(payload.author)
        const text = readText(payload.text)

        if (!room || !author || !text) {
            return RaitonResponses("room, author and text are required", null, HttpStatus.BAD_REQUEST)
        }

        if (!this.joinedRooms.has(room)) {
            return RaitonResponses(`Join ${room} before writing`, null, HttpStatus.FORBIDDEN)
        }

        const message = this.chat.append(room, author, text)

        return RaitonResponses("Message stored", {
            message,
            historySize: this.chat.history(room).length,
        }, HttpStatus.CREATED)
    }

    @OnSocketEvent("history")
    history(payload: RoomInput = {}) {
        const room = readText(payload.room)

        if (!room) return RaitonResponses("room is required", null, HttpStatus.BAD_REQUEST)
        if (!this.joinedRooms.has(room)) {
            return RaitonResponses(`Join ${room} before reading`, null, HttpStatus.FORBIDDEN)
        }

        return RaitonResponses("Room history", {
            room,
            messages: this.chat.history(room),
        }, HttpStatus.OK)
    }

    @OnSocketEvent("leave")
    leave(payload: RoomInput = {}) {
        const room = readText(payload.room)

        if (!room) return RaitonResponses("room is required", null, HttpStatus.BAD_REQUEST)

        this.joinedRooms.delete(room)

        return RaitonResponses(`Left ${room}`, {
            room,
            rooms: [...this.joinedRooms],
        }, HttpStatus.OK)
    }
}

function readText(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

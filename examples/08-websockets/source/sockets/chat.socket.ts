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
import {ChatService, MAX_MESSAGE_LENGTH} from "../chat/chat.service.ts"
import type {
    JoinRoomInput,
    RetractMessageInput,
    RoomInput,
    SendMessageInput,
} from "../chat/chat.types.ts"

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

        // Length is checked on the trimmed text, before the room membership:
        // an oversized frame is a payload error even for a joined room, and
        // the boundary is inclusive (`MAX_MESSAGE_LENGTH` is accepted).
        if (text.length > MAX_MESSAGE_LENGTH) {
            return RaitonResponses(
                `text is too long (max ${MAX_MESSAGE_LENGTH} characters)`,
                null,
                HttpStatus.BAD_REQUEST,
            )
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

    /**
     * `retract` shows a per-message authorization check: joining a room is not
     * enough, the caller must be the author. The instance state protects the
     * room membership; the shared history protects the message ownership.
     */
    @OnSocketEvent("retract")
    retract(payload: RetractMessageInput = {}) {
        const room = readText(payload.room)
        const id = readText(payload.id)
        const author = readText(payload.author)

        if (!room || !id || !author) {
            return RaitonResponses("room, id and author are required", null, HttpStatus.BAD_REQUEST)
        }

        if (!this.joinedRooms.has(room)) {
            return RaitonResponses(`Join ${room} before retracting`, null, HttpStatus.FORBIDDEN)
        }

        const message = this.chat.find(room, id)
        if (!message) {
            return RaitonResponses(`Message ${id} not found`, null, HttpStatus.NOT_FOUND)
        }

        // Author names are the identity used by this demo. A real application
        // would compare a verified user id, never a client-provided name.
        if (message.author !== author) {
            return RaitonResponses("Only the author can retract this message", null, HttpStatus.FORBIDDEN)
        }

        this.chat.remove(room, id)

        return RaitonResponses("Message retracted", {
            room,
            id,
            historySize: this.chat.history(room).length,
        }, HttpStatus.OK)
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

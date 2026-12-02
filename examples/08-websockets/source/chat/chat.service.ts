import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {ChatMessage} from "./chat.types.ts"

const MAX_MESSAGES_PER_ROOM = 100

/**
 * État partagé entre toutes les connexions socket (singleton) et les routes
 * HTTP de snapshot. C'est ce service qui rend l'exemple « temps réel » : chaque
 * instance transiente de socket écrit dans le même historique.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class ChatService {
    private readonly rooms = new Map<string, ChatMessage[]>()
    private activeConnections = 0

    connectionOpened(): void {
        this.activeConnections += 1
    }

    connectionClosed(): void {
        this.activeConnections = Math.max(0, this.activeConnections - 1)
    }

    join(room: string): ChatMessage[] {
        this.ensureRoom(room)
        return this.history(room)
    }

    append(room: string, author: string, text: string): ChatMessage {
        const messages = this.ensureRoom(room)
        const message: ChatMessage = {
            id: crypto.randomUUID(),
            room,
            author,
            text,
            createdAt: new Date().toISOString(),
        }

        messages.push(message)
        if (messages.length > MAX_MESSAGES_PER_ROOM) messages.shift()

        return message
    }

    history(room: string): ChatMessage[] {
        return [...(this.rooms.get(room) ?? [])]
    }

    roomNames(): string[] {
        return [...this.rooms.keys()].sort()
    }

    stats(): {connections: number; rooms: number; messages: number} {
        let messages = 0
        for (const entries of this.rooms.values()) messages += entries.length

        return {
            connections: this.activeConnections,
            rooms: this.rooms.size,
            messages,
        }
    }

    clear(): void {
        this.rooms.clear()
        this.activeConnections = 0
    }

    private ensureRoom(room: string): ChatMessage[] {
        const existing = this.rooms.get(room)
        if (existing) return existing

        const created: ChatMessage[] = []
        this.rooms.set(room, created)
        return created
    }
}

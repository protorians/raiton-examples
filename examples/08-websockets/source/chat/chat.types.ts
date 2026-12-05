export interface ChatMessage {
    id: string
    room: string
    author: string
    text: string
    createdAt: string
}

export interface JoinRoomInput {
    room?: string
    author?: string
}

export interface SendMessageInput {
    room?: string
    author?: string
    text?: string
}

export interface RoomInput {
    room?: string
}

export interface RetractMessageInput {
    room?: string
    id?: string
    author?: string
}

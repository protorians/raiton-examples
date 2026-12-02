export interface TimelineEntry {
    event: string
    eventId: string
    correlationId?: string
    causationId?: string
    at: string
}

export interface UserView {
    id: string
    email: string
    name: string
    plan: "free" | "pro"
    registeredAt: string
    welcomeEmailQueued: boolean
    timeline: TimelineEntry[]
}

export interface RegisterUserBody {
    email?: string
    name?: string
    plan?: "free" | "pro"
}

export interface WelcomeEmailPayload {
    userId: string
    email: string
    name: string
}

export interface ReceiptEmailPayload {
    userId: string
    email: string
    amount: number
}

export interface ReportPayload {
    userId: string
    fail?: boolean
}

export interface SignupInput {
    email?: string
    name?: string
}

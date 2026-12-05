export interface Task {
    id: string
    title: string
    done: boolean
    createdAt: string
}

export interface CreateTaskInput {
    title: string
}

export type UpdateTaskInput = Partial<Pick<Task, "title" | "done">>

/**
 * Filter accepted by the service. Kept free of HTTP concerns: the controller
 * parses query strings and hands plain values to the business layer.
 */
export interface TaskFilter {
    done?: boolean
    q?: string
}

export interface TaskStats {
    total: number
    done: number
    pending: number
    completionRate: number
}

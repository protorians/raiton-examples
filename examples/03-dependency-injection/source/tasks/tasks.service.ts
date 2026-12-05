import {LifetimeEnum} from "@protorians/core"
import {Inject, Injectable} from "raiton/framework"
import {AuditService} from "./audit.service.ts"
import type {CreateTaskInput, Task, TaskFilter, TaskStats, UpdateTaskInput} from "./task.types.ts"
import {TasksRepository} from "./tasks.repository.ts"

export class TaskNotFoundError extends Error {
    constructor(id: string) {
        super(`Tâche introuvable : ${id}`)
        this.name = "TaskNotFoundError"
    }
}

export class TaskAlreadyDoneError extends Error {
    constructor(id: string) {
        super(`Tâche déjà terminée : ${id}`)
        this.name = "TaskAlreadyDoneError"
    }
}

@Injectable(LifetimeEnum.SINGLETON)
export class TasksService {
    constructor(
        @Inject(TasksRepository) private readonly repository: TasksRepository,
        @Inject(AuditService) private readonly audit: AuditService,
    ) {
    }

    list(filter: TaskFilter = {}): Task[] {
        const needle = filter.q?.trim().toLowerCase()

        return this.repository.all().filter((task) => {
            if (filter.done !== undefined && task.done !== filter.done) return false
            if (needle && !task.title.toLowerCase().includes(needle)) return false
            return true
        })
    }

    stats(): TaskStats {
        const total = this.repository.all().length
        const done = this.repository.all().filter((task) => task.done).length

        return {
            total,
            done,
            pending: total - done,
            completionRate: total === 0 ? 0 : Math.round((done / total) * 100),
        }
    }

    get(id: string): Task {
        const task = this.repository.find(id)
        if (!task) throw new TaskNotFoundError(id)
        return task
    }

    create(input: CreateTaskInput): Task {
        const task: Task = {
            id: crypto.randomUUID(),
            title: input.title,
            done: false,
            createdAt: new Date().toISOString(),
        }

        this.repository.save(task)
        this.audit.record(`created:${task.id}`)
        return task
    }

    update(id: string, input: UpdateTaskInput): Task {
        const task = this.get(id)
        const updated: Task = {
            ...task,
            ...(input.title !== undefined ? {title: input.title} : {}),
            ...(input.done !== undefined ? {done: input.done} : {}),
        }

        this.repository.save(updated)
        this.audit.record(`updated:${id}`)
        return updated
    }

    /**
     * Dedicated transition instead of a generic `update`. A second completion
     * is a business conflict, not a silent no-op, so the caller can surface
     * `409` and the audit trail stays truthful.
     */
    complete(id: string): Task {
        const task = this.get(id)
        if (task.done) throw new TaskAlreadyDoneError(id)

        const updated: Task = {...task, done: true}
        this.repository.save(updated)
        this.audit.record(`completed:${id}`)
        return updated
    }

    remove(id: string): void {
        if (!this.repository.delete(id)) throw new TaskNotFoundError(id)
        this.audit.record(`removed:${id}`)
    }
}

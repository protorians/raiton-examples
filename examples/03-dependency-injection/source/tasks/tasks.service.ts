import {LifetimeEnum} from "@protorians/core"
import {Inject, Injectable} from "raiton/framework"
import {AuditService} from "./audit.service.ts"
import type {CreateTaskInput, Task, UpdateTaskInput} from "./task.types.ts"
import {TasksRepository} from "./tasks.repository.ts"

export class TaskNotFoundError extends Error {
    constructor(id: string) {
        super(`Tâche introuvable : ${id}`)
        this.name = "TaskNotFoundError"
    }
}

@Injectable(LifetimeEnum.SINGLETON)
export class TasksService {
    constructor(
        @Inject(TasksRepository) private readonly repository: TasksRepository,
        @Inject(AuditService) private readonly audit: AuditService,
    ) {
    }

    list(): Task[] {
        return this.repository.all()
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

    remove(id: string): void {
        if (!this.repository.delete(id)) throw new TaskNotFoundError(id)
        this.audit.record(`removed:${id}`)
    }
}

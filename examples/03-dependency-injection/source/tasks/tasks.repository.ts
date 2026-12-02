import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Task} from "./task.types.ts"

/**
 * Dépôt en mémoire. `SINGLETON` garantit une seule instance partagée par le
 * scope par défaut : les données survivent entre les requêtes.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class TasksRepository {
    private readonly tasks = new Map<string, Task>()

    initializedAt?: Date
    mounted = false

    onInit(): void {
        this.initializedAt = new Date()
    }

    onMount(): void {
        this.mounted = true
    }

    onUnmount(): void {
        this.mounted = false
        this.tasks.clear()
    }

    all(): Task[] {
        return [...this.tasks.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    }

    find(id: string): Task | undefined {
        return this.tasks.get(id)
    }

    save(task: Task): Task {
        this.tasks.set(task.id, task)
        return task
    }

    delete(id: string): boolean {
        return this.tasks.delete(id)
    }

    clear(): void {
        this.tasks.clear()
    }
}

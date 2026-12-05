import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Task} from "./task.types.ts"

/**
 * In-memory repository. `SINGLETON` guarantees one instance per scope, so the
 * data and the lifecycle flags survive across requests.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class TasksRepository {
    private readonly tasks = new Map<string, Task>()

    initializedAt?: Date
    mounted = false

    /** Ordered trace used by the tests to prove the hook order. */
    readonly lifecycle: string[] = []

    onInit(): void {
        this.lifecycle.push("onInit")
        this.initializedAt = new Date()
    }

    onMount(): void {
        this.lifecycle.push("onMount")
        this.mounted = true
    }

    onUnmount(): void {
        this.lifecycle.push("onUnmount")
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

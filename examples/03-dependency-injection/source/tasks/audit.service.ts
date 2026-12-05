import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

/**
 * Cross-cutting service injected into `TasksService` to illustrate a full
 * chain: controller → service → repository + audit.
 *
 * `SINGLETON` matters here: the audit trail must survive between requests.
 * The default lifetime of `@Injectable()` without an argument is `TRANSIENT`.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class AuditService {
    private readonly items: AuditEntry[] = []

    record(action: string): void {
        this.items.push({action, at: new Date().toISOString()})
    }

    /** Newest first; capped so a long-running process cannot leak memory. */
    get recent(): AuditEntry[] {
        return [...this.items].reverse().slice(0, 20)
    }

    get total(): number {
        return this.items.length
    }

    clear(): void {
        this.items.length = 0
    }
}

export interface AuditEntry {
    action: string
    at: string
}

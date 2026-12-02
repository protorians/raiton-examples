import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

export interface AuditEntry {
    action: string
    at: string
}

/**
 * Petit service transversal injecté dans `TasksService` pour illustrer une
 * chaîne d'injection : contrôleur → service → dépôt + audit.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class AuditService {
    private readonly items: AuditEntry[] = []

    record(action: string): void {
        this.items.push({action, at: new Date().toISOString()})
    }

    get recent(): AuditEntry[] {
        return [...this.items].reverse().slice(0, 20)
    }

    clear(): void {
        this.items.length = 0
    }
}

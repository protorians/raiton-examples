import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

export interface HookAuditEntry {
    phase: string
    detail?: unknown
    at: string
}

/**
 * Journal partagé par les hooks de cycle de vie, les hooks d'artefacts et le
 * contrôleur. Les tests peuvent vérifier l'ordre exact des phases.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class HookAuditService {
    private readonly entries: HookAuditEntry[] = []

    record(phase: string, detail?: unknown): void {
        this.entries.push({phase, detail, at: new Date().toISOString()})
    }

    get trail(): HookAuditEntry[] {
        return [...this.entries]
    }

    phases(): string[] {
        return this.entries.map((entry) => entry.phase)
    }

    clear(): void {
        this.entries.length = 0
    }
}

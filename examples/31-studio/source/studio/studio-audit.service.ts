import {randomUUID} from "node:crypto"
import type {StudioCapabilityId} from "@raiton/studio"

export interface StudioActionRecord {
    id: string
    action: string
    resource: string | null
    capability: StudioCapabilityId
    decision: "allowed"
    actorId: string | null
    tenantId: string | null
    correlationId: string
    occurredAt: string
}

export interface RecordStudioActionInput {
    action: string
    resource?: string | null
    capability: StudioCapabilityId
    actorId?: string | null
    tenantId?: string | null
    correlationId?: string | null
}

/**
 * In-memory audit trail.
 *
 * Studio emits a typed `StudioAction` event and writes an audit proof with the
 * actor, the tenant, the decision and a correlation id. The example keeps the
 * proof in memory so tests stay deterministic and no sensitive value is stored.
 */
export class StudioAuditLog {
    private readonly entries: StudioActionRecord[] = []

    record(input: RecordStudioActionInput): StudioActionRecord {
        const entry: StudioActionRecord = {
            id: randomUUID(),
            action: input.action,
            resource: input.resource ?? null,
            capability: input.capability,
            decision: "allowed",
            actorId: input.actorId ?? null,
            tenantId: input.tenantId ?? null,
            correlationId: input.correlationId ?? randomUUID(),
            occurredAt: new Date().toISOString(),
        }

        this.entries.unshift(entry)
        return entry
    }

    list(tenantId?: string | null): StudioActionRecord[] {
        return tenantId
            ? this.entries.filter((entry) => entry.tenantId === tenantId)
            : [...this.entries]
    }

    clear(): void {
        this.entries.length = 0
    }
}

export const studioAuditLog = new StudioAuditLog()

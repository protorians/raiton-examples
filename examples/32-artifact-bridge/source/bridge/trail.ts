export interface BridgeTrailEntry {
    phase: string
    detail?: unknown
    at: number
}

const trail: BridgeTrailEntry[] = []

/**
 * Trace partagée par le middleware, les hooks et le plugin montés par le
 * bridge. Elle reste hors DI pour être utilisable depuis les descripteurs
 * fonctionnels (`{middleware}`, `{hook}`).
 */
export const bridgeTrail = {
    record(phase: string, detail?: unknown): void {
        trail.push({phase, detail, at: Date.now()})
    },

    entries(): BridgeTrailEntry[] {
        return [...trail]
    },

    phases(): string[] {
        return trail.map((entry) => entry.phase)
    },

    clear(): void {
        trail.length = 0
    },
}

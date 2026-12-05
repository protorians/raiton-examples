import {defineModule} from "raiton/framework"
import type {ModuleAdapter, ModuleContext, ModuleHealth} from "raiton/types"

export type AnalyticsOptions = {
    endpoint?: string
}

export interface AnalyticsDescriptor {
    endpoint: string | null
}

/**
 * Memory adapter used to illustrate the three health states.
 *
 * A real adapter would probe an external collector. Here the presence of an
 * endpoint is enough: no endpoint means `degraded`, not `down`, because the
 * module still works locally and only loses remote delivery.
 */
export class MemoryAnalyticsAdapter implements ModuleAdapter {
    readonly name = "memory"

    constructor(private readonly endpoint?: string) {
    }

    describe(): AnalyticsDescriptor {
        return {endpoint: this.endpoint ?? null}
    }

    health(): ModuleHealth {
        if (!this.endpoint) {
            return {
                status: "degraded",
                message: "No analytics endpoint configured",
                details: {endpoint: null},
            }
        }

        return {status: "ok", details: {endpoint: this.endpoint}}
    }

    close(): void {
        // Nothing to release: the adapter keeps no external connection.
    }
}

/**
 * Third module used by the example to show a `degraded` health state.
 *
 * `experiments` declares a dependency on `events`. The module manager only
 * accepts capabilities the definition declares: selecting `experiments` alone
 * is valid here because `events` is a declared prerequisite and the manager
 * resolves it. Selecting an undeclared name fails with
 * `MODULE_CAPABILITY_MISSING`.
 */
export const analyticsModule = defineModule<{options: AnalyticsOptions}>({
    name: "analytics",
    version: "0.1.0",
    description: "Analytics en mémoire, dégradé sans endpoint",
    capabilities: [
        {name: "events", default: true},
        {name: "experiments", requires: ["events"], default: false},
    ],
    provides: ["analytics:service"],
    adapter: {
        name: "memory",
        create: (context) => new MemoryAnalyticsAdapter(
            context.config.options?.endpoint,
        ),
    },
    setup: (context: ModuleContext<{options: AnalyticsOptions}>) => {
        const adapter = context.services.get<MemoryAnalyticsAdapter>("analytics:adapter")
        if (adapter) context.services.set("analytics:service", adapter)
    },
    health: (context) => {
        const adapter = context.services.get<MemoryAnalyticsAdapter>("analytics:adapter")
        return adapter?.health() ?? {status: "down", message: "Adapter missing"}
    },
})

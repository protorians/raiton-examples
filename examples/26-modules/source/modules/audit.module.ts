import "reflect-metadata"
import {Module} from "raiton/framework"
import type {ModuleContext, ModuleHealth} from "raiton/types"

/**
 * Module de classe : `@Module()` enregistre un singleton injectable et rend le
 * module découvrable par le scanner (`*.module.ts`).
 *
 * L'audit conserve ses entrées en mémoire et expose son état via `health()`.
 */
@Module({
    name: "audit",
    version: "0.1.0",
    description: "Journal d'audit en mémoire",
    capabilities: [
        {name: "trail", default: true},
    ],
    provides: ["audit:service"],
})
export class AuditModule {
    private readonly entries: string[] = []

    setup(context: ModuleContext): void {
        context.services.set("audit:service", this)
    }

    teardown(): void {
        this.entries.length = 0
    }

    record(action: string): void {
        this.entries.push(action)
    }

    get trail(): string[] {
        return [...this.entries]
    }

    health(): ModuleHealth {
        return {
            status: "ok",
            details: {entries: this.entries.length},
        }
    }
}

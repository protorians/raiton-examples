import {
    Cron,
    Every,
    Inject,
    Scheduler,
    Task,
    Timeout,
} from "raiton/framework"
import type {TaskContextInterface} from "raiton/types"
import {ReportsService} from "../reports/reports.service.ts"
import type {ReportFormat} from "../reports/report.types.ts"

export interface GenerateReportPayload {
    format?: ReportFormat
}

/**
 * Artifact `*.scheduler.ts` découvert au boot. Le scanner résout l'instance via
 * le conteneur : le service `ReportsService` est donc le singleton partagé avec
 * les contrôleurs HTTP.
 *
 * - `@Cron` : expression 5 ou 6 champs, exécutée selon `timezone`.
 * - `@Every` : intervalle ; `immediate: true` déclenche un premier passage.
 * - `@Timeout` : une seule exécution après le délai.
 * - `@Task` : tâche nommée, dispatchable ou consommée depuis une file.
 */
@Scheduler({name: "maintenance", queue: "default", timezone: "UTC"})
export class MaintenanceScheduler {
    constructor(@Inject(ReportsService) private readonly reports: ReportsService) {
    }

    @Cron("0 3 * * *", {name: "maintenance:daily-cleanup", timezone: "Europe/Paris"})
    dailyCleanup(ctx: TaskContextInterface): void {
        this.reports.recordRun(ctx.name, ctx.trigger)
    }

    @Every("30s", {name: "maintenance:heartbeat", immediate: true})
    heartbeat(ctx: TaskContextInterface): void {
        this.reports.recordRun(ctx.name, ctx.trigger)
    }

    @Timeout("10s", {name: "maintenance:warmup"})
    warmup(ctx: TaskContextInterface): void {
        this.reports.recordRun(ctx.name, ctx.trigger)
    }

    @Task("reports:generate", {
        queue: "reports",
        consume: true,
        concurrency: 2,
        retries: 2,
        retryDelay: 100,
        timeout: 5_000,
    })
    generate(ctx: TaskContextInterface<GenerateReportPayload>): ReturnType<ReportsService["generate"]> {
        const report = this.reports.generate(ctx.payload?.format ?? "summary", ctx.id)
        this.reports.recordRun(ctx.name, ctx.trigger, report.id)
        return report
    }
}

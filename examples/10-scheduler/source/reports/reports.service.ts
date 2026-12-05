import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {TaskTriggerType} from "raiton/types"
import type {Report, ReportFormat, RunEntry} from "./report.types.ts"

/**
 * Petit store mémoire partagé par les jobs planifiés, les tâches nommées et
 * les routes HTTP. Il rend l'exécution asynchrone observable dans l'exemple.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class ReportsService {
    private readonly reports: Report[] = []
    private readonly runs: RunEntry[] = []

    generate(format: ReportFormat, taskId?: string): Report {
        const report: Report = {
            id: crypto.randomUUID(),
            format,
            generatedAt: new Date().toISOString(),
            ...(taskId ? {taskId} : {}),
        }

        this.reports.push(report)
        if (this.reports.length > 50) this.reports.shift()

        return report
    }

    find(id: string): Report | undefined {
        return this.reports.find((report) => report.id === id)
    }

    remove(id: string): boolean {
        const index = this.reports.findIndex((report) => report.id === id)
        if (index === -1) return false

        this.reports.splice(index, 1)
        return true
    }

    list(): Report[] {
        return [...this.reports].reverse()
    }

    recordRun(job: string, trigger: TaskTriggerType, reportId?: string): RunEntry {
        const entry: RunEntry = {
            id: crypto.randomUUID(),
            job,
            trigger,
            at: new Date().toISOString(),
            ...(reportId ? {reportId} : {}),
        }

        this.runs.push(entry)
        if (this.runs.length > 100) this.runs.shift()

        return entry
    }

    runLog(): RunEntry[] {
        return [...this.runs].reverse()
    }

    clear(): void {
        this.reports.length = 0
        this.runs.length = 0
    }
}

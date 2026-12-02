import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {ReportPayload} from "./job.types.ts"

export interface GeneratedReport {
    id: string
    userId: string
    jobId?: string
    generatedAt: string
}

@Injectable(LifetimeEnum.SINGLETON)
export class ReportService {
    private readonly reports: GeneratedReport[] = []
    private readonly failures: Array<{jobId?: string; error: string; at: string}> = []

    generate(payload: ReportPayload, jobId?: string): GeneratedReport {
        const report: GeneratedReport = {
            id: crypto.randomUUID(),
            userId: payload.userId,
            ...(jobId ? {jobId} : {}),
            generatedAt: new Date().toISOString(),
        }

        this.reports.push(report)
        if (this.reports.length > 50) this.reports.shift()
        return report
    }

    recordFailure(jobId: string | undefined, error: string): void {
        this.failures.push({jobId, error, at: new Date().toISOString()})
        if (this.failures.length > 50) this.failures.shift()
    }

    list(): GeneratedReport[] {
        return [...this.reports].reverse()
    }

    failureLog() {
        return [...this.failures].reverse()
    }

    clear(): void {
        this.reports.length = 0
        this.failures.length = 0
    }
}

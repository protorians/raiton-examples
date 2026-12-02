import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {TaskTriggerType} from "raiton/types"

export type ReportFormat = "summary" | "detail"

export interface Report {
    id: string
    format: ReportFormat
    generatedAt: string
    taskId?: string
}

export interface RunEntry {
    id: string
    job: string
    trigger: TaskTriggerType
    at: string
    reportId?: string
}

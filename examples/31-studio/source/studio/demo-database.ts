import type {
    DatabaseInspection,
    DatabaseTable,
    ExplainPlan,
    ProjectDatabaseInspector,
    QueryInput,
    QueryResult,
    RowsInput,
    RowsPage,
    StudioFilter,
    StudioSort,
} from "@raiton/studio"

import {demoDatabaseRows, demoDatabaseTables} from "./fixtures/runtime.ts"

export type DemoDatabaseRow = Record<string, unknown>

function cloneRows(rows: Record<string, DemoDatabaseRow[]>): Record<string, DemoDatabaseRow[]> {
    return Object.fromEntries(
        Object.entries(rows).map(([table, entries]) => [table, entries.map((row) => ({...row}))]),
    )
}

function matches(row: DemoDatabaseRow, filter: StudioFilter): boolean {
    const value = row[filter.field]
    switch (filter.operator) {
        case "eq":
            return value === filter.value
        case "neq":
            return value !== filter.value
        case "gt":
            return Number(value) > Number(filter.value)
        case "gte":
            return Number(value) >= Number(filter.value)
        case "lt":
            return Number(value) < Number(filter.value)
        case "lte":
            return Number(value) <= Number(filter.value)
        case "contains":
            return String(value ?? "").includes(String(filter.value ?? ""))
        case "in":
            return Array.isArray(filter.value) && filter.value.includes(value)
        default:
            return true
    }
}

function sortRows(rows: DemoDatabaseRow[], sort?: StudioSort): DemoDatabaseRow[] {
    if (!sort) return rows
    const direction = sort.direction === "desc" ? -1 : 1
    return [...rows].sort((left, right) => {
        const a = left[sort.field]
        const b = right[sort.field]
        if (a === b) return 0
        if (a === null || a === undefined) return -1 * direction
        if (b === null || b === undefined) return direction
        return (a < b ? -1 : 1) * direction
    })
}

function scalar(raw: string): unknown {
    const value = raw.trim()
    if (/^null$/i.test(value)) return null
    if (/^true$/i.test(value)) return true
    if (/^false$/i.test(value)) return false
    if (/^-?\d+$/.test(value)) return Number(value)
    if (/^-?\d+\.\d+$/.test(value)) return Number(value)
    const quoted = /^'(.*)'$/.exec(value) ?? /^"(.*)"$/.exec(value)
    if (quoted) return quoted[1]!.replace(/''/g, "'")
    return value
}

function splitList(raw: string): string[] {
    return raw
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
}

function rowFromColumns(columns: string[], values: string[]): DemoDatabaseRow {
    const row: DemoDatabaseRow = {}
    columns.forEach((column, index) => {
        row[column.trim().replace(/^["`]|["`]$/g, "")] = scalar(values[index] ?? "null")
    })
    return row
}

/**
 * Small in-memory project database used by the example.
 *
 * Reads, exports, EXPLAIN and safe writes (INSERT/UPDATE/DELETE with a WHERE
 * clause) are supported so every Studio database surface can be exercised
 * without a real database or connection string.
 */
export class DemoProjectDatabase implements ProjectDatabaseInspector {
    private readonly data: Record<string, Array<DemoDatabaseRow>>

    constructor(
        private readonly tablesDefinition: DatabaseTable[] = demoDatabaseTables(),
        rows: Record<string, Array<DemoDatabaseRow>> = demoDatabaseRows(),
        private readonly now: () => number = () => Date.now(),
    ) {
        this.data = cloneRows(rows)
        for (const table of this.tablesDefinition) {
            if (!this.data[table.name]) this.data[table.name] = []
            table.rowCount = this.data[table.name]!.length
        }
    }

    detect(): DatabaseInspection {
        return {
            orm: "prisma",
            connectionEnv: "DATABASE_URL",
            dialect: "postgres",
            schema: "public",
            tables: this.tables(),
            inspectedAt: new Date(this.now()).toISOString(),
        }
    }

    tables(): DatabaseTable[] {
        return this.tablesDefinition.map((table) => ({
            ...table,
            rowCount: this.data[table.name]?.length ?? table.rowCount,
            columns: table.columns.map((column) => ({...column})),
            foreignKeys: table.foreignKeys.map((foreignKey) => ({...foreignKey})),
            indexes: table.indexes.map((index) => ({...index, columns: [...index.columns]})),
            maskedColumns: table.maskedColumns ? [...table.maskedColumns] : undefined,
        }))
    }

    rowsOf(table: string): Array<DemoDatabaseRow> {
        return (this.data[table] ?? []).map((row) => ({...row}))
    }

    rows(input: RowsInput): RowsPage {
        const source = this.data[input.table]
        if (!source) throw new Error(`Unknown table: ${input.table}`)
        let entries = source.map((row) => ({...row}))
        for (const filter of input.filters ?? []) entries = entries.filter((row) => matches(row, filter))
        entries = sortRows(entries, input.sort)
        const total = entries.length
        const limit = Math.max(0, input.limit)
        const offset = Math.max(0, input.offset)
        return {items: entries.slice(offset, offset + limit), total, limit, offset}
    }

    explain(input: QueryInput): ExplainPlan {
        const table = /from\s+["`]?(\w+)/i.exec(input.sql)?.[1] ?? "unknown"
        const rows = this.data[table]?.length ?? 0
        return {
            plan: [
                `Limit  (cost=0.00..${(rows * 0.12).toFixed(2)} rows=${Math.min(rows, input.maxRows ?? 1_000)} width=64)`,
                `  ->  Seq Scan on ${table}  (cost=0.00..${(rows * 0.12).toFixed(2)} rows=${rows} width=64)`,
            ].join("\n"),
            estimatedRows: rows,
            durationMs: 1,
        }
    }

    query(input: QueryInput): QueryResult {
        const started = this.now()
        const sql = input.sql.trim().replace(/;+\s*$/, "")
        const statement = /^([a-zA-Z]+)/.exec(sql)?.[1]?.toUpperCase() ?? ""

        if (statement === "SELECT") {
            return this.select(sql, started)
        }
        if (statement === "INSERT") {
            return this.insert(sql, started)
        }
        if (statement === "UPDATE") {
            return this.update(sql, started)
        }
        if (statement === "DELETE") {
            return this.delete(sql, started)
        }

        throw new Error(`Unsupported demo database statement: ${statement || sql.slice(0, 20)}`)
    }

    private select(sql: string, started: number): QueryResult {
        const match =
            /^select\s+(.+?)\s+from\s+["`]?(\w+)["`]?(?:\s+where\s+(\w+)\s*=\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|[^\s]+))?(?:\s+order\s+by\s+(\w+)(?:\s+(asc|desc))?)?(?:\s+limit\s+(\d+))?$/i.exec(
                sql,
            )
        if (!match) throw new Error("Only simple SELECT statements are supported by the demo database.")
        const projection = match[1]!.trim()
        const table = match[2]!
        const source = this.data[table]
        if (!source) throw new Error(`Unknown table: ${table}`)

        let entries = source.map((row) => ({...row}))
        if (match[3]) {
            const field = match[3]
            const value = scalar(match[4] ?? "null")
            entries = entries.filter((row) => row[field] === value)
        }
        if (match[5]) entries = sortRows(entries, {field: match[5], direction: match[6] === "desc" ? "desc" : "asc"})
        const limit = match[7] ? Math.min(Number(match[7]), 1_000) : 1_000
        entries = entries.slice(0, limit)

        if (/^count\(\*\)$/i.test(projection)) {
            return {
                columns: ["count"],
                rows: [{count: entries.length}],
                rowCount: 1,
                durationMs: this.now() - started,
                mode: "read",
            }
        }

        const fields =
            projection === "*"
                ? null
                : splitList(projection).map((field) => field.replace(/^["`]|["`]$/g, ""))
        const rows = fields
            ? entries.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])))
            : entries
        return {
            columns: rows[0] ? Object.keys(rows[0]) : [],
            rows,
            rowCount: rows.length,
            durationMs: this.now() - started,
            mode: "read",
        }
    }

    private insert(sql: string, started: number): QueryResult {
        const match =
            /^insert\s+into\s+["`]?(\w+)["`]?\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)$/i.exec(sql)
        if (!match) throw new Error("Only INSERT ... VALUES statements are supported by the demo database.")
        const table = match[1]!
        const source = this.data[table]
        if (!source) throw new Error(`Unknown table: ${table}`)
        const row = rowFromColumns(splitList(match[2]!), splitList(match[3]!))
        if (!row.id) row.id = `demo_${table}_${this.now()}`
        source.push(row)
        return {
            columns: Object.keys(row),
            rows: [{...row}],
            rowCount: 1,
            durationMs: this.now() - started,
            mode: "write",
        }
    }

    private update(sql: string, started: number): QueryResult {
        const match = /^update\s+["`]?(\w+)["`]?\s+set\s+(.+?)\s+where\s+(\w+)\s*=\s*(.+)$/i.exec(sql)
        if (!match) throw new Error("Only UPDATE ... SET ... WHERE statements are supported by the demo database.")
        const table = match[1]!
        const source = this.data[table]
        if (!source) throw new Error(`Unknown table: ${table}`)
        const assignments = splitList(match[2]!).map((assignment) => {
            const [field, ...rest] = assignment.split("=")
            return {field: field!.trim().replace(/^["`]|["`]$/g, ""), value: scalar(rest.join("="))}
        })
        const field = match[3]!
        const value = scalar(match[4]!)
        const updated = source.filter((row) => row[field] === value)
        for (const row of updated) {
            for (const assignment of assignments) row[assignment.field] = assignment.value
        }
        return {
            columns: updated[0] ? Object.keys(updated[0]) : [],
            rows: updated.map((row) => ({...row})),
            rowCount: updated.length,
            durationMs: this.now() - started,
            mode: "write",
        }
    }

    private delete(sql: string, started: number): QueryResult {
        const match = /^delete\s+from\s+["`]?(\w+)["`]?\s+where\s+(\w+)\s*=\s*(.+)$/i.exec(sql)
        if (!match) throw new Error("Only DELETE ... WHERE statements are supported by the demo database.")
        const table = match[1]!
        const source = this.data[table]
        if (!source) throw new Error(`Unknown table: ${table}`)
        const field = match[2]!
        const value = scalar(match[3]!)
        const kept = source.filter((row) => row[field] !== value)
        const deleted = source.length - kept.length
        this.data[table] = kept
        return {
            columns: ["deleted"],
            rows: [{deleted}],
            rowCount: deleted,
            durationMs: this.now() - started,
            mode: "write",
        }
    }
}

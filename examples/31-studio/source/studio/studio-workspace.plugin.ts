import type {PluginScope} from "raiton/core"
import {Plugin} from "raiton/framework"
import {HttpMethod} from "raiton/framework"
import {
    createStudioFetchHandler,
    StudioRuntime,
    type StudioKernel,
} from "@raiton/studio"

import {createStudioWorkspace} from "./workspace.ts"

type StudioFetchHandler = ReturnType<typeof createStudioFetchHandler>

const METHODS = [
    HttpMethod.GET,
    HttpMethod.POST,
    HttpMethod.PUT,
    HttpMethod.PATCH,
    HttpMethod.DELETE,
    HttpMethod.HEAD,
    HttpMethod.OPTIONS,
] as const

const MAX_DEPTH = 8

function headersOf(source: unknown): Headers {
    const headers = new Headers()
    if (source instanceof Headers) {
        source.forEach((value, name) => headers.set(name, value))
        return headers
    }
    if (source && typeof source === "object") {
        for (const [name, value] of Object.entries(source as Record<string, unknown>)) {
            if (value === undefined || value === null) continue
            headers.set(name, Array.isArray(value) ? value.join(",") : String(value))
        }
    }
    return headers
}

/**
 * Converts a Raiton request context into a Web `Request` understood by
 * `createStudioFetchHandler`. The body parser already parsed JSON payloads, so
 * the object is serialized again with the original headers preserved.
 */
export function studioRequestFromContext(context: any): Request {
    const headers = headersOf(context?.req?.headers)
    const rawUrl = String(context?.req?.url ?? context?.state?.url ?? "/")
    const host = headers.get("host") ?? "localhost"
    const url = /^https?:\/\//i.test(rawUrl)
        ? new URL(rawUrl)
        : new URL(rawUrl, `http://${host}`)
    const method = String(context?.req?.method ?? "GET").toUpperCase()
    headers.delete("content-length")

    let body: BodyInit | undefined
    if (method !== "GET" && method !== "HEAD") {
        const parsed = context?.req?.body
        if (parsed !== undefined && parsed !== null) {
            if (typeof parsed === "string") {
                body = parsed
            } else if (parsed instanceof Uint8Array) {
                body = parsed as BodyInit
            } else if (parsed instanceof ReadableStream) {
                body = parsed
            } else {
                body = JSON.stringify(parsed)
                if (!headers.has("content-type")) headers.set("content-type", "application/json")
            }
        }
    }

    return new Request(url, {
        method,
        headers,
        body,
        ...(body instanceof ReadableStream ? {duplex: "half"} : {}),
    } as RequestInit)
}

/**
 * Mounts the complete Studio surface (API + shipped SPA) on the host
 * application under `studio.basePath`.
 *
 * The artifact bridge discovers this local plugin through the `*.plugin.ts`
 * suffix, exactly like the package bridge discovers `StudioPlugin`. No manual
 * registration is required in `main.ts`.
 */
@Plugin({name: "studio-workspace"})
export class StudioWorkspacePlugin {
    private kernel: StudioKernel | null = null
    private handler: StudioFetchHandler | null = null

    async setup(scope: PluginScope): Promise<void> {
        const kernel = await createStudioWorkspace()
        this.kernel = kernel
        this.handler = createStudioFetchHandler(kernel)

        // Mount the rich kernel immediately, then re-assert it on start: the
        // package bridge mounts `StudioPlugin` after the local scan, and both
        // must end on the workspace kernel that owns the demo data.
        StudioRuntime.use(kernel)
        scope.addHook("onStart", () => {
            StudioRuntime.use(kernel)
        })

        const base = kernel.config.basePath
        const prefix = base === "/" ? "" : base
        scope.route(HttpMethod.GET, base, (context: any) => this.handle(context))
        scope.route(HttpMethod.HEAD, base, (context: any) => this.handle(context))

        for (let depth = 1; depth <= MAX_DEPTH; depth += 1) {
            const path = `${prefix}/${Array.from({length: depth}, (_, index) => `:s${index + 1}`).join("/")}`
            for (const method of METHODS) {
                scope.route(method, path, (context: any) => this.handle(context))
            }
        }
    }

    private handle(context: any): Promise<Response> | Response {
        if (!this.handler) {
            return new Response(
                JSON.stringify({error: true, code: "STUDIO_WORKSPACE_NOT_READY"}),
                {status: 503, headers: {"content-type": "application/json"}},
            )
        }
        return this.handler(studioRequestFromContext(context))
    }
}

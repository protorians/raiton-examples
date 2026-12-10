import type {ContextInterface} from "raiton/types"
import {bridgeTrail} from "./trail.ts"

/**
 * Hooks de cycle de vie montés par `{hook: "onRequest"}` et
 * `{hook: "onResponse"}`. Contrairement aux hooks d'artefacts, ils couvrent
 * toute la requête, y compris les 404, 405 et les erreurs.
 */
export const markRequestStart = (context: ContextInterface): void => {
    context.state.bridgeStartedAt = performance.now()
    bridgeTrail.record("lifecycle:onRequest", context.req.method)
}

export const auditResponse = (context: ContextInterface): void => {
    const startedAt = context.state.bridgeStartedAt
    bridgeTrail.record("lifecycle:onResponse", {
        status: context.state.responseStatus ?? 200,
        durationMs: typeof startedAt === "number"
            ? Math.round(performance.now() - startedAt)
            : null,
    })
}

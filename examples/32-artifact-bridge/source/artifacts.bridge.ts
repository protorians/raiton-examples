import {defineArtifactBridge} from "raiton/core"
import {ReportAuditHook} from "./bridge/report-audit.hook.ts"
import {auditResponse, markRequestStart} from "./bridge/lifecycle.hooks.ts"
import {requestStamp} from "./bridge/request-stamp.middleware.ts"
import {localAuditPlugin} from "./legacy/local-audit.ts"
import {ReportController} from "./legacy/report.handlers.ts"

/**
 * Bridge local du projet : allowlist explicite des artefacts que le scan par
 * suffixe ne peut pas découvrir.
 *
 * - une classe déjà importée est classifiée par ses métadonnées ;
 * - `middleware` ajoute un middleware global ;
 * - `hook` ajoute un hook de cycle de vie ;
 * - `artifactHook` ajoute un hook `@HookFor(...)` ;
 * - `plugin` délègue à `application.register(plugin)`.
 *
 * Les artefacts des dépendances directes (`@raiton/i18n`) ne passent pas par
 * ce fichier : ils sont découverts via `package.json#raiton.artifacts`.
 */
export default defineArtifactBridge({
    artifacts: [
        ReportController,
        {middleware: requestStamp, name: "request-stamp"},
        {hook: "onRequest", handler: markRequestStart, name: "bridge-request-start"},
        {hook: "onResponse", handler: auditResponse, name: "bridge-response-audit", priority: 10},
        {artifactHook: ReportAuditHook, name: "report-audit"},
        {plugin: localAuditPlugin, name: "local-audit"},
    ],
})

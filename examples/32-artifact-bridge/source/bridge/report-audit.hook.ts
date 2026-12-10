import {After, Before, HookFor} from "raiton/framework"
import {ReportController} from "../legacy/report.handlers.ts"
import {bridgeTrail} from "./trail.ts"

/**
 * Hook d'artefact monté par `{artifactHook: ReportAuditHook}`.
 *
 * `ReportController` porte `@Hookable({include: ["summary"]})` : les phases
 * observent la méthode sans remplacer ses arguments ni son résultat.
 */
@HookFor(ReportController)
export class ReportAuditHook {
    @Before("summary")
    beforeSummary(): void {
        bridgeTrail.record("artifact-hook:before:summary")
    }

    @After("summary")
    afterSummary(): void {
        bridgeTrail.record("artifact-hook:after:summary")
    }
}

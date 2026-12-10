import {Controllable, Get, Hookable} from "raiton/framework"
import {bridgeTrail} from "../bridge/trail.ts"

/**
 * Contrôleur volontairement hors convention : le fichier ne finit pas par
 * `.controller.ts`. Le scanner par suffixe l'ignore ; seul le bridge le monte
 * (`ReportController` est importé statiquement dans `artifacts.bridge.ts`).
 */
@Controllable("/reports")
@Hookable({
    include: ["summary"],
    exceptionPolicy: "propagate",
})
export class ReportController {
    @Get("/summary")
    summary() {
        bridgeTrail.record("handler:reports:summary")
        return {
            source: "source/legacy/report.handlers.ts",
            discoveredBy: "source/artifacts.bridge.ts",
            items: [
                {id: "rpt-001", status: "published"},
                {id: "rpt-002", status: "draft"},
            ],
        }
    }
}

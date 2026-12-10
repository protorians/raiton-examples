import path from "node:path"
import {BridgeLoader} from "raiton/core"
import {Controllable, Get} from "raiton/framework"

/**
 * Contrôleur conventionnel (`.controller.ts`) monté par le scan.
 *
 * Il expose le manifeste du bridge tel que le framework l'a résolu :
 * origine `bridge` ou `package`, artefacts non résolus et diagnostics stables.
 */
@Controllable("/bridge")
export class BridgeController {
    @Get("/inventory")
    inventory() {
        const descriptor = BridgeLoader.current
        const state = BridgeLoader.state
        const artifacts = descriptor?.artifacts ?? []

        return {
            file: descriptor?.file ?? null,
            loaded: state.loaded,
            packages: descriptor?.packages ?? [],
            localFiles: (descriptor?.localFiles ?? []).map((file) =>
                path.relative(process.cwd(), file).split(path.sep).join("/"),
            ),
            artifacts: artifacts.map((artifact) => ({
                name: artifact.name,
                kind: artifact.kind,
                origin: artifact.origin,
                package: artifact.package ?? null,
                module: artifact.module ?? null,
            })),
            unresolved: descriptor?.unresolved ?? [],
            diagnostics: state.diagnostics.map((diagnostic) => ({
                code: diagnostic.code,
                severity: diagnostic.severity,
                message: diagnostic.message,
                action: diagnostic.action,
            })),
            counts: {
                total: artifacts.length,
                bridge: artifacts.filter((artifact) => artifact.origin === "bridge").length,
                package: artifacts.filter((artifact) => artifact.origin === "package").length,
            },
        }
    }
}

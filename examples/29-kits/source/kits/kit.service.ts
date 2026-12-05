import {LifetimeEnum} from "@protorians/core"
import {
    HttpException,
    HttpStatus,
    Injectable,
    installKit,
    KitError,
    KitRegistry,
    scaffoldKit,
} from "raiton/framework"
import type {KitDefinition, KitState} from "raiton/types"
import "../kits/index.ts"

/**
 * Passerelle HTTP entre le registre de kits et l'application.
 *
 * Le registre est global (`KitRegistry`), mais l'état d'installation est local
 * au service : un kit peut être enregistré sans être installé, et une
 * installation échouée reste visible dans `list()` via `status: "failed"`.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class KitService {
    private readonly states = new Map<string, KitState>()

    list() {
        return KitRegistry.list().map((kit) => {
            const state = this.states.get(kit.name)
            return {
                name: kit.name,
                version: kit.version,
                description: kit.description,
                requires: kit.requires ?? [],
                compliance: kit.compliance ?? [],
                capabilities: kit.capabilities ?? [],
                resources: kit.resources ?? [],
                status: state?.status ?? "registered",
                installed: state?.status === "installed",
            }
        })
    }

    async install(
        name: string,
        capabilities?: string[] | Record<string, boolean>,
    ): Promise<KitState> {
        const kit = this.definition(name)

        let state: KitState
        try {
            // Sans sélection explicite, `resolveKitCapabilities()` active les
            // capacités déclarées `default: true`.
            state = await installKit(kit, capabilities === undefined ? {} : {capabilities})
        } catch (error) {
            // Une capacité non déclarée est une erreur du client, pas du serveur :
            // `resolveKitCapabilities()` lève un `KitError("KIT_INVALID")`.
            if (error instanceof KitError && error.code === "KIT_INVALID") {
                throw new HttpException(error.message, HttpStatus.BAD_REQUEST, error.code)
            }
            throw error
        }

        // L'état est conservé même en échec : `list()` le reflète ensuite.
        this.states.set(name, state)

        if (state.status === "failed") {
            throw new HttpException(
                `Kit "${name}" installation failed: ${state.error ?? "unknown error"}`,
                HttpStatus.INTERNAL_SERVER_ERROR,
                "KIT_INSTALL_FAILED",
            )
        }

        return state
    }

    scaffold(name: string) {
        return scaffoldKit(this.definition(name))
    }

    /** Résout un kit du registre ou lève un 404 stable `KIT_NOT_FOUND`. */
    private definition(name: string): KitDefinition {
        const kit = KitRegistry.get(name)
        if (!kit) {
            throw new HttpException(
                `Kit inconnu : ${name}`,
                HttpStatus.NOT_FOUND,
                "KIT_NOT_FOUND",
            )
        }

        return kit
    }
}

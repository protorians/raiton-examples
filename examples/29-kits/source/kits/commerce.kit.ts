import {Kit} from "raiton/framework"
import type {KitContext} from "raiton/types"

export interface CatalogDescriptor {
    resources: string[]
    capabilities: string[]
}

/**
 * Kit métier de classe : il assemble des modules génériques (auth, notify,
 * storage, payments) et ajoute ses ressources, capacités et conformité.
 */
@Kit({
    name: "commerce",
    version: "0.1.0",
    description: "Catalogue, panier et commandes",
    requires: ["auth", "notify", "storage", "payments"],
    capabilities: [
        {name: "catalog", default: true},
        {name: "checkout", requires: ["catalog"], default: true},
        {name: "subscriptions", default: false},
    ],
    resources: [
        {name: "Product", kind: "entity"},
        {name: "Order", kind: "entity"},
        {name: "CheckoutWorkflow", kind: "workflow"},
    ],
    compliance: ["PCI-DSS"],
})
export class CommerceKit {
    setup(context: KitContext): void {
        const descriptor: CatalogDescriptor = {
            resources: context.definition.resources?.map((resource) => resource.name) ?? [],
            capabilities: [...context.enabledCapabilities],
        }

        context.services.set("commerce:catalog", descriptor)
    }
}

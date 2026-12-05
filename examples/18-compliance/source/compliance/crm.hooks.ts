import type {ComplianceKernel} from "@raiton/compliance"

const registered = new WeakSet<ComplianceKernel>()

/**
 * Le cœur de conformité ne fouille jamais une base arbitraire : chaque module
 * expose ses hooks. Ici, un faux CRM déclare comment collecter et effacer ses
 * données pour les demandes DSR.
 */
export function registerCrmHooks(kernel: ComplianceKernel): void {
    if (registered.has(kernel)) return
    registered.add(kernel)

    kernel.hooks.register({
        module: "crm",
        classify({classification}) {
            void classification
        },
        collect() {
            return {
                module: "crm",
                items: [
                    {email: "ada@example.com", phone: "+33123456789", consent: "granted"},
                    {email: "support@example.com", phone: "+33111222333", consent: "granted"},
                ],
            }
        },
        erase() {
            return {module: "crm", deleted: 2, complete: true}
        },
        object() {
            return {recorded: true}
        },
        retain({policy}) {
            // Le module propriétaire exécute la rétention lui-même ; le kernel
            // ne connaît ni la table ni la mécanique de suppression.
            return {
                handled: true,
                affected: 1,
                message: `Donnée purgée par la politique ${policy.name}`,
            }
        },
    })
}

import type {VaultKernel} from "@raiton/vault"

const initialized = new WeakSet<VaultKernel>()

/**
 * Ensures the demo key exists once per kernel. Key generation is not an upsert:
 * a second `generate()` with the same alias would raise KEY_ALIAS_CONFLICT. The
 * WeakSet guards the hot path, and the alias is checked first so a key created
 * through `POST /vault/keys` is reused instead of failing.
 */
export async function ensureKey(kernel: VaultKernel): Promise<void> {
    if (initialized.has(kernel)) return

    const existing = await kernel.keys.list({tenantId: "acme"})
    if (!existing.some(key => key.alias === "customer-pii")) {
        await kernel.keys.generate({
            alias: "customer-pii",
            tenantId: "acme",
            actor: {actorId: "example", tenantId: "acme"},
        })
    }

    initialized.add(kernel)
}

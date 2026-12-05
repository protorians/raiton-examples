import {LifetimeEnum} from "@protorians/core"
import {
    decryptEntity,
    encryptEntity,
    Injectable,
    VaultRuntime,
} from "raiton/framework"
import type {
    VaultEnvelope,
    VaultHealth,
    VaultKeyRecord,
} from "raiton/types"
import {Account, type AccountInput} from "./account.entity.ts"

/**
 * Façade applicative du vault. Elle ne connaît que `VaultRuntime` : le provider
 * local est remplaçable par un KMS sans changer les contrôleurs.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class SecretsService {
    private get vault() {
        return VaultRuntime.get()
    }

    seal(plaintext: string, aad?: string): Promise<VaultEnvelope> {
        return this.vault.encrypt(plaintext, aad ? {aad} : {})
    }

    open(envelope: VaultEnvelope, aad?: string): Promise<string> {
        return this.vault.decryptText(envelope, aad ? {aad} : {})
    }

    /**
     * Toutes les versions de toutes les clés, triées par identifiant puis par
     * version. Les statuts `active` / `retired` / `revoked` racontent le cycle
     * de vie sans exposer la matière cryptographique.
     */
    keys(): Promise<VaultKeyRecord[]> {
        return this.vault.provider.listKeys()
    }

    /**
     * Ajoute une version à la clé `keyId`. L'ancienne version passe `retired`
     * mais reste utilisable en déchiffrement : les enveloppes existantes
     * conservent leur `keyVersion`.
     */
    rotate(keyId: string): Promise<VaultKeyRecord> {
        return this.vault.rotate(keyId)
    }

    sign(payload: string): Promise<string> {
        return this.vault.sign(payload)
    }

    verify(payload: string, signature: string): Promise<boolean> {
        return this.vault.verify(payload, signature)
    }

    async sealAccount(input: AccountInput) {
        const stored = await encryptEntity(this.vault, new Account(input))
        return {id: stored.id, email: stored.email, secret: stored.secret}
    }

    async openAccount(stored: {id: string; email: string; secret: VaultEnvelope}) {
        // Reconstruire une instance d'`Account` restaure la métadonnée
        // `@Encrypted()` : un objet JSON brut ne porte pas la métadonnée de
        // classe nécessaire à `decryptEntity()`.
        const account = new Account({
            id: stored.id,
            email: stored.email,
            secret: stored.secret as unknown as string,
        })
        const clear = await decryptEntity(this.vault, account)
        return {id: clear.id, email: clear.email, secret: clear.secret}
    }

    health(): Promise<VaultHealth> {
        return this.vault.health()
    }
}

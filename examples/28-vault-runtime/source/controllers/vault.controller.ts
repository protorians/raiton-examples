import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Post,
    VaultError,
} from "raiton/framework"
import type {VaultEnvelope} from "raiton/types"
import type {AccountInput} from "../vault/account.entity.ts"
import {SecretsService} from "../vault/secrets.service.ts"

interface SealInput {
    plaintext?: string
    aad?: string
}

interface OpenInput {
    envelope?: VaultEnvelope
    aad?: string
}

interface SignInput {
    payload?: string
}

interface VerifyInput {
    payload?: string
    signature?: string
}

interface RotateInput {
    keyId?: string
}

/**
 * Traduction des codes `VaultError` en statuts HTTP.
 *
 * Le contrat cryptographique reste inchangé : seul le transport change. Un
 * client peut donc réagir au `code` sans analyser le message.
 *
 * - `VAULT_INVALID_ENVELOPE` → `400` : l'enveloppe n'est pas au format v1/AES-GCM.
 * - `VAULT_KEY_NOT_FOUND` → `404` : la clé ou la version demandée n'existe pas.
 * - `VAULT_KEY_REVOKED` → `410` : la version de clé a été révoquée.
 * - `VAULT_KEY_DESTROYED` → `410` : la matière a été détruite (crypto-shredding).
 * - `VAULT_KEY_USAGE_MISMATCH` → `422` : la clé n'est pas une clé AES-GCM.
 * - `VAULT_INVALID_KEY_MATERIAL` → `422` : la matière de clé est invalide.
 * - `VAULT_DECRYPT_FAILED` → `422` : AAD erroné ou ciphertext altéré.
 * - `VAULT_DISABLED` → `503` : le coffre n'est pas configuré dans ce processus.
 */
const VAULT_ERROR_STATUS: Record<VaultError["code"], HttpStatus> = {
    VAULT_INVALID_ENVELOPE: HttpStatus.BAD_REQUEST,
    VAULT_KEY_NOT_FOUND: HttpStatus.NOT_FOUND,
    VAULT_KEY_REVOKED: HttpStatus.GONE,
    VAULT_KEY_DESTROYED: HttpStatus.GONE,
    VAULT_KEY_USAGE_MISMATCH: HttpStatus.UNPROCESSABLE_ENTITY,
    VAULT_INVALID_KEY_MATERIAL: HttpStatus.UNPROCESSABLE_ENTITY,
    VAULT_DECRYPT_FAILED: HttpStatus.UNPROCESSABLE_ENTITY,
    VAULT_DISABLED: HttpStatus.SERVICE_UNAVAILABLE,
}

@Controllable("/vault")
export class VaultController {
    constructor(@Inject(SecretsService) private readonly secrets: SecretsService) {
    }

    @Get("/health")
    health() {
        return this.secrets.health()
    }

    /**
     * `GET /api/vault/keys`
     *
     * Key metadata only: identifiers, versions, statuses and timestamps. The
     * key material never leaves the provider.
     */
    @Get("/keys")
    async keys() {
        return {keys: await this.secrets.keys()}
    }

    /**
     * `POST /api/vault/keys/rotate`
     *
     * Creates the next version of a key. The previous version becomes
     * `retired` and stays usable for decryption, so existing envelopes remain
     * readable while new ones use the highest version.
     */
    @Post("/keys/rotate")
    async rotate(@Body() input: RotateInput) {
        if (typeof input?.keyId !== "string" || !input.keyId.trim()) {
            throw new HttpException(
                "keyId est requis",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }

        try {
            return {key: await this.secrets.rotate(input.keyId)}
        } catch (error) {
            return this.failWith(error)
        }
    }

    @Post("/seal")
    async seal(@Body() input: SealInput) {
        const plaintext = input?.plaintext ?? ""
        if (typeof plaintext !== "string") {
            throw new HttpException(
                "plaintext doit être une chaîne",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }
        if (input?.aad !== undefined && typeof input.aad !== "string") {
            throw new HttpException(
                "aad doit être une chaîne",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }

        try {
            return {envelope: await this.secrets.seal(plaintext, input?.aad)}
        } catch (error) {
            return this.failWith(error)
        }
    }

    @Post("/open")
    async open(@Body() input: OpenInput) {
        if (!input?.envelope || typeof input.envelope !== "object") {
            throw new HttpException(
                "envelope est requis",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }

        try {
            return {plaintext: await this.secrets.open(input.envelope, input.aad)}
        } catch (error) {
            return this.failWith(error)
        }
    }

    @Post("/sign")
    async sign(@Body() input: SignInput) {
        const payload = input?.payload ?? ""
        if (typeof payload !== "string") {
            throw new HttpException(
                "payload doit être une chaîne",
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }
        return {signature: await this.secrets.sign(payload)}
    }

    @Post("/verify")
    async verify(@Body() input: VerifyInput) {
        return {
            valid: await this.secrets.verify(input?.payload ?? "", input?.signature ?? ""),
        }
    }

    @Post("/accounts/seal")
    async sealAccount(@Body() input: AccountInput) {
        return {account: await this.secrets.sealAccount(input)}
    }

    @Post("/accounts/open")
    async openAccount(@Body() input: {id: string; email: string; secret: VaultEnvelope}) {
        try {
            return {account: await this.secrets.openAccount(input)}
        } catch (error) {
            return this.failWith(error)
        }
    }

    private failWith(error: unknown): never {
        if (error instanceof VaultError) {
            throw new HttpException(
                error.message,
                VAULT_ERROR_STATUS[error.code] ?? HttpStatus.INTERNAL_SERVER_ERROR,
                error.code,
            )
        }
        throw error
    }
}

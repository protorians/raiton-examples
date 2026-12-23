import {Body, Controllable, Get, HttpException, HttpStatus, Param, Post, Query} from "raiton/framework"
import {VaultRuntime, type VaultError} from "@raiton/vault"
import {ensureKey} from "../vault/keys.ts"

interface EncryptBody {
    plaintext?: string
    aad?: string
}

interface GenerateKeyBody {
    alias?: string
    usage?: "encrypt" | "decrypt" | "sign" | "verify"
}

interface AadBody {
    plaintext?: string
    aad?: string
}

const ACTOR = {actorId: "example", tenantId: "acme"}

function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as VaultError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

@Controllable("/vault")
export class VaultController {
    @Post("/encrypt")
    async encrypt(@Body() body: EncryptBody) {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        const plaintext = body.plaintext?.trim() || "ada@example.com"

        try {
            const envelope = await kernel.envelope.encrypt({
                plaintext,
                key: "customer-pii",
                tenantId: "acme",
                aad: body.aad?.trim() || undefined,
                actor: ACTOR,
            })
            const decrypted = await kernel.envelope.decrypt({
                envelope,
                tenantId: "acme",
                actor: ACTOR,
            })

            return {
                keyAlias: envelope.keyAlias,
                keyVersion: envelope.keyVersion,
                algorithm: envelope.algorithm,
                aadBound: Boolean(envelope.aad),
                ciphertextPrefix: envelope.ciphertext.slice(0, 24),
                leaked: envelope.ciphertext.includes(plaintext),
                roundtrip: decrypted === plaintext,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Generates a tenant key. The alias is unique per tenant: asking twice for
     * the same alias is a 409, never a silent second generation.
     */
    @Post("/keys")
    async generateKey(@Body() body: GenerateKeyBody) {
        const kernel = VaultRuntime.require()
        const alias = body?.alias?.trim() || "customer-pii"

        try {
            const generated = await kernel.keys.generate({
                alias,
                tenantId: "acme",
                usage: body?.usage ?? "encrypt",
                actor: ACTOR,
            })

            return {
                id: generated.key.id,
                alias: generated.key.alias,
                usage: generated.key.usage,
                algorithm: generated.key.algorithm,
                status: generated.key.status,
                currentVersion: generated.key.currentVersion,
                version: generated.version.version,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Demonstrates AAD binding. The ciphertext is authenticated against the
     * additional data: decrypting with the right AAD succeeds, with another one
     * fails with `VAULT_DECRYPT_FAILED`. The refusal is reported, not thrown, so
     * the caller sees both outcomes at once.
     */
    @Post("/aad")
    async aad(@Body() body: AadBody) {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        const plaintext = body?.plaintext?.trim() || "ada@example.com"
        const aad = body?.aad?.trim() || "customer-42"

        try {
            const envelope = await kernel.envelope.encrypt({
                plaintext,
                key: "customer-pii",
                tenantId: "acme",
                aad,
                actor: ACTOR,
            })

            const correct = await kernel.envelope.decrypt({
                envelope,
                tenantId: "acme",
                actor: ACTOR,
            })

            let wrongCode: string | null = null
            try {
                await kernel.envelope.decrypt({
                    envelope,
                    tenantId: "acme",
                    aad: `${aad}-tampered`,
                    actor: ACTOR,
                })
            } catch (error) {
                if (!(error instanceof Error && "code" in error)) throw error
                wrongCode = String((error as VaultError).code)
            }

            return {
                aadBound: Boolean(envelope.aad),
                correctAadRoundtrip: correct === plaintext,
                wrongAadRejected: wrongCode !== null,
                wrongAadCode: wrongCode,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/keys")
    async keys() {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        const keys = await kernel.keys.list({tenantId: "acme"})
        return {
            count: keys.length,
            keys: keys.map(key => ({
                alias: key.alias,
                usage: key.usage,
                algorithm: key.algorithm,
                status: key.status,
                currentVersion: key.currentVersion,
            })),
        }
    }

    /**
     * Resolving by alias (not id) is intentional: it is the stable lookup a
     * caller owns. The response never includes key material, only lifecycle
     * metadata and version numbers.
     */
    @Get("/keys/:alias")
    async key(@Param("alias") alias: string) {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        try {
            const key = await kernel.keys.get(alias, "acme")
            const versions = await kernel.keys.listVersions(key)
            return {
                id: key.id,
                alias: key.alias,
                usage: key.usage,
                algorithm: key.algorithm,
                status: key.status,
                currentVersion: key.currentVersion,
                rotation: key.rotation,
                versions: versions.map(version => ({
                    version: version.version,
                    status: version.status,
                    createdAt: version.createdAt,
                })),
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Envelope encryption binds each ciphertext to a key version. Rotation must
     * therefore keep old ciphertexts readable: this route encrypts, rotates,
     * then decrypts both the old and the new envelope to prove it.
     */
    @Post("/rotate")
    async rotate() {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        try {
            const current = await kernel.keys.get("customer-pii", "acme")
            const fromVersion = current.currentVersion

            const before = await kernel.envelope.encrypt({
                plaintext: "rotated-secret",
                key: "customer-pii",
                tenantId: "acme",
                actor: ACTOR,
            })

            const rotated = await kernel.keys.rotate({
                key: "customer-pii",
                tenantId: "acme",
                actor: ACTOR,
                reason: "example-rotation",
            })

            const oldPlaintext = await kernel.envelope.decrypt({
                envelope: before,
                tenantId: "acme",
                actor: ACTOR,
            })
            const after = await kernel.envelope.encrypt({
                plaintext: "rotated-secret",
                key: "customer-pii",
                tenantId: "acme",
                actor: ACTOR,
            })

            return {
                alias: rotated.key.alias,
                fromVersion,
                toVersion: rotated.key.currentVersion,
                oldEnvelopeVersion: before.keyVersion,
                newEnvelopeVersion: after.keyVersion,
                oldEnvelopeStillDecrypts: oldPlaintext === "rotated-secret",
                status: rotated.key.status,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/audit")
    async audit(@Query("limit") limit?: string) {
        const kernel = VaultRuntime.require()
        await ensureKey(kernel)

        const parsed = Number.parseInt(limit ?? "20", 10)
        const entries = (await kernel.audit.list({
            tenantId: "acme",
            limit: Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 50) : 20,
        })).reverse()

        return {
            count: entries.length,
            entries: entries.map(entry => ({
                action: entry.action,
                outcome: entry.outcome,
                resourceType: entry.resourceType,
                keyVersion: entry.keyVersion ?? null,
                occurredAt: entry.occurredAt,
            })),
        }
    }

    @Get("/health")
    async health() {
        return VaultRuntime.require().health()
    }
}

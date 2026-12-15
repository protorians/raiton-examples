import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    createVaultHarness,
    decryptEntity,
    decryptFields,
    encryptEntity,
    encryptFields,
    VaultRuntime,
} from "raiton/framework"
import type {VaultHarness} from "raiton/framework"
import type {VaultEnvelope} from "raiton/types"
import {Account} from "../source/vault/account.entity.ts"
import {SecretsService} from "../source/vault/secrets.service.ts"
import {VaultController} from "../source/controllers/vault.controller.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

function httpApp(): Application {
    const app = new Application({prefix: "/api"})
    compileController(VaultController, app)
    return app
}

let harness: VaultHarness

beforeEach(() => {
    harness = createVaultHarness("test-master-key-at-least-32-characters")
    VaultRuntime.use(harness.vault)
})

afterEach(() => {
    VaultRuntime.reset()
})

describe("28 — vault runtime (framework)", () => {
    describe("enveloppe et AAD", () => {
        it("produit une enveloppe v1 complète et la déchiffre", async () => {
            const envelope = await harness.vault.encrypt("donnée sensible", {aad: "user:42"})

            expect(envelope).toMatchObject({
                v: 1,
                keyId: "default",
                keyVersion: 1,
                algorithm: "aes-256-gcm",
                aad: "user:42",
            })
            expect(Buffer.from(envelope.iv, "base64")).toHaveLength(12)
            expect(Buffer.from(envelope.tag, "base64")).toHaveLength(16)
            expect(Buffer.from(envelope.ciphertext, "base64").length).toBeGreaterThan(0)
            // Le clair n'apparaît jamais dans l'enveloppe sérialisée.
            expect(JSON.stringify(envelope)).not.toContain("donnée sensible")
            expect(Number.isNaN(Date.parse(envelope.createdAt ?? ""))).toBe(false)

            // L'AAD voyage dans l'enveloppe : sans option, `decrypt` le relit.
            expect(await harness.vault.decryptText(envelope, {aad: "user:42"})).toBe("donnée sensible")
            expect(await harness.vault.decryptText(envelope)).toBe("donnée sensible")
        })

        it("rejette un AAD différent en VAULT_DECRYPT_FAILED", async () => {
            const envelope = await harness.vault.encrypt("donnée sensible", {aad: "user:42"})
            const error: any = await harness.vault
                .decryptText(envelope, {aad: "user:43"})
                .catch((reason) => reason)

            expect(error.name).toBe("VaultError")
            expect(error.code).toBe("VAULT_DECRYPT_FAILED")
            expect(error.message).toBe("Unable to decrypt the envelope")
            expect(error.details.cause).toBeString()

            // Un AAD optionnel non fourni laisse l'enveloppe lisible.
            const withoutAad = await harness.vault.encrypt("sans aad")
            expect(withoutAad.aad).toBeUndefined()
            expect(await harness.vault.decryptText(withoutAad)).toBe("sans aad")
        })

        it("accepte la chaîne vide et l'unicode, avec un IV unique par appel", async () => {
            const empty = await harness.vault.encrypt("")
            expect(empty.ciphertext).toBe("")
            expect(await harness.vault.decryptText(empty)).toBe("")

            const first = await harness.vault.encrypt("répétition 🔐")
            const second = await harness.vault.encrypt("répétition 🔐")
            expect(first.iv).not.toBe(second.iv)
            expect(first.ciphertext).not.toBe(second.ciphertext)
            expect(await harness.vault.decryptText(first)).toBe("répétition 🔐")
            expect(await harness.vault.decryptText(second)).toBe("répétition 🔐")
        })

        it("refuse une enveloppe hors format v1/AES-GCM", async () => {
            const good = await harness.vault.encrypt("x")

            for (const bad of [
                {...good, v: 2},
                {...good, algorithm: "aes-256-cbc"},
                null,
            ]) {
                await expect(harness.vault.decryptText(bad as unknown as VaultEnvelope))
                    .rejects.toMatchObject({
                        name: "VaultError",
                        code: "VAULT_INVALID_ENVELOPE",
                        message: "Unsupported vault envelope",
                    })
            }
        })

        it("distingue clé/version inconnue et ciphertext altéré", async () => {
            const good = await harness.vault.encrypt("intègre")

            await expect(harness.vault.decryptText({...good, keyId: "nope"}))
                .rejects.toMatchObject({
                    code: "VAULT_KEY_NOT_FOUND",
                    message: 'Key "nope" version 1 was not found',
                })

            await expect(harness.vault.decryptText({...good, keyVersion: 9}))
                .rejects.toMatchObject({
                    code: "VAULT_KEY_NOT_FOUND",
                    message: 'Key "default" version 9 was not found',
                })

            await expect(harness.vault.decryptText({
                ...good,
                ciphertext: Buffer.from("altéré").toString("base64"),
            })).rejects.toMatchObject({code: "VAULT_DECRYPT_FAILED"})
        })
    })

    describe("signature, rotation et effacement", () => {
        it("signe en HMAC déterministe et refuse les signatures invalides", async () => {
            const signature = await harness.vault.sign("payload")

            expect(signature).toBe(await harness.vault.sign("payload"))
            expect(signature).toMatch(/^[A-Za-z0-9_-]+$/)
            expect(await harness.vault.verify("payload", signature)).toBe(true)
            expect(await harness.vault.verify("payload-alt", signature)).toBe(false)
            expect(await harness.vault.verify("payload", "")).toBe(false)
            expect(await harness.vault.verify("payload", signature.slice(0, -2))).toBe(false)

            const emptySignature = await harness.vault.sign("")
            expect(await harness.vault.verify("", emptySignature)).toBe(true)
        })

        it("tourne les clés : ancienne version retirée mais toujours déchiffrable", async () => {
            const before = await harness.vault.encrypt("v1")
            expect(before.keyVersion).toBe(1)

            const record = await harness.vault.rotate("default")
            expect(record).toMatchObject({
                id: "default",
                version: 2,
                algorithm: "aes-256-gcm",
                status: "active",
            })

            const keys = await harness.vault.provider.listKeys()
            expect(keys.map((key) => [key.version, key.status])).toEqual([
                [1, "retired"],
                [2, "active"],
            ])
            expect(keys[0].rotatedAt).toBeString()

            const after = await harness.vault.encrypt("v2")
            expect(after.keyVersion).toBe(2)
            expect(await harness.vault.decryptText(before)).toBe("v1")
            expect(await harness.vault.decryptText(after)).toBe("v2")

            await expect(harness.vault.rotate("missing")).rejects.toMatchObject({
                code: "VAULT_KEY_NOT_FOUND",
                message: 'Key "missing" does not exist',
            })
        })

        it("invalide les signatures émises avant rotation", async () => {
            const signature = await harness.vault.sign("contrat")

            await harness.vault.rotate("default")

            expect(await harness.vault.verify("contrat", signature)).toBe(false)
            expect(await harness.vault.verify("contrat", await harness.vault.sign("contrat"))).toBe(true)
        })

        it("détruit la matière par shred, sans ressusciter les anciennes enveloppes", async () => {
            const envelope = await harness.vault.encrypt("à effacer")

            expect(await harness.vault.shred("missing")).toBe(false)
            expect(await harness.vault.shred("default")).toBe(true)
            await expect(harness.vault.decryptText(envelope)).rejects.toMatchObject({
                code: "VAULT_KEY_DESTROYED",
            })

            // Idempotent : la révocation répétée reste un succès.
            expect(await harness.vault.shred("default")).toBe(true)
            expect(await harness.vault.health()).toEqual({
                status: "degraded",
                provider: "local",
                keys: 1,
            })

            // Une nouvelle écriture crée la version suivante, l'ancienne reste
            // définitivement illisible.
            const revived = await harness.vault.encrypt("nouveau")
            expect(revived.keyVersion).toBe(2)
            expect(await harness.vault.decryptText(revived)).toBe("nouveau")
            await expect(harness.vault.decryptText(envelope)).rejects.toMatchObject({
                code: "VAULT_KEY_DESTROYED",
            })
        })

        it("rapporte la santé du coffre avant et après la première clé", async () => {
            expect(await harness.vault.health()).toEqual({
                status: "degraded",
                provider: "local",
                keys: 0,
                message: "No key has been created yet",
            })

            await harness.vault.encrypt("x")

            expect(await harness.vault.health()).toEqual({
                status: "ok",
                provider: "local",
                keys: 1,
            })
        })
    })

    describe("champs chiffrés", () => {
        it("chiffre et déchiffre le champ décoré @Encrypted", async () => {
            const account = new Account({
                id: "account_1",
                email: "ada@example.com",
                secret: "IBAN-FR76-0000",
            })

            const stored = await encryptEntity(harness.vault, account)
            expect(stored.secret).toBeObject()
            expect((stored.secret as unknown as VaultEnvelope).ciphertext).toBeString()
            expect((stored.secret as unknown as VaultEnvelope).v).toBe(1)
            expect(stored.email).toBe("ada@example.com")
            expect(stored.id).toBe("account_1")

            const clear = await decryptEntity(harness.vault, stored)
            expect(clear.secret).toBe("IBAN-FR76-0000")
            expect(clear.email).toBe("ada@example.com")
        })

        it("chiffre une sélection de champs d'un objet brut, sans toucher au reste", async () => {
            const record = {pan: "4242 4242", holder: "Ada", note: null}
            const sealed = await encryptFields(harness.vault, record, ["pan", "note"])

            expect(sealed.holder).toBe("Ada")
            expect(sealed.note).toBeNull()
            expect((sealed.pan as unknown as VaultEnvelope).algorithm).toBe("aes-256-gcm")

            const clear = await decryptFields(harness.vault, sealed as any, ["pan", "note"])
            expect(clear).toEqual({pan: "4242 4242", holder: "Ada", note: null})
        })
    })

    describe("façade applicative", () => {
        it("expose seal, open, keys et rotate hors HTTP", async () => {
            const service = new SecretsService()
            const envelope = await service.seal("façade", "tenant:1")

            expect(await service.open(envelope, "tenant:1")).toBe("façade")
            expect((await service.keys()).map((key) => [key.version, key.status])).toEqual([[1, "active"]])

            const rotated = await service.rotate("default")
            expect(rotated.version).toBe(2)
            expect(await service.open(envelope, "tenant:1")).toBe("façade")
        })
    })

    describe("surface HTTP", () => {
        it("scelle, ouvre, signe, vérifie et chiffre un compte", async () => {
            const app = httpApp()

            const sealed = await request(app, "POST", "/api/vault/seal", {
                plaintext: "secret http",
                aad: "request:1",
            })
            expect(sealed.statusCode).toBe(200)
            expect(sealed.body.envelope).toMatchObject({
                v: 1,
                keyId: "default",
                keyVersion: 1,
                aad: "request:1",
            })

            const opened = await request(app, "POST", "/api/vault/open", {
                envelope: sealed.body.envelope,
                aad: "request:1",
            })
            expect(opened.statusCode).toBe(200)
            expect(opened.body).toEqual({plaintext: "secret http"})

            const reopened = await request(app, "POST", "/api/vault/open", {
                envelope: sealed.body.envelope,
            })
            expect(reopened.body.plaintext).toBe("secret http")

            const signed = await request(app, "POST", "/api/vault/sign", {payload: "contrat"})
            expect(signed.body.signature).toBeString()

            const verified = await request(app, "POST", "/api/vault/verify", {
                payload: "contrat",
                signature: signed.body.signature,
            })
            expect(verified.body).toEqual({valid: true})

            const tampered = await request(app, "POST", "/api/vault/verify", {
                payload: "contrat-altere",
                signature: signed.body.signature,
            })
            expect(tampered.body).toEqual({valid: false})

            const account = await request(app, "POST", "/api/vault/accounts/seal", {
                id: "account_2",
                email: "grace@example.com",
                secret: "CVV-123",
            })
            expect(account.body.account.secret).toBeObject()

            const clear = await request(app, "POST", "/api/vault/accounts/open", account.body.account)
            expect(clear.body.account).toEqual({
                id: "account_2",
                email: "grace@example.com",
                secret: "CVV-123",
            })

            const health = await request(app, "GET", "/api/vault/health")
            expect(health.statusCode).toBe(200)
            expect(health.body).toEqual({status: "ok", provider: "local", keys: 1})
        })

        it("mappe les erreurs du coffre en 400/404/410/422", async () => {
            const app = httpApp()

            const sealed = await request(app, "POST", "/api/vault/seal", {
                plaintext: "secret http",
                aad: "request:1",
            })
            const envelope = sealed.body.envelope

            const missing = await request(app, "POST", "/api/vault/open", {})
            expect(missing.statusCode).toBe(400)
            expect(missing.body).toMatchObject({
                error: true,
                code: "VALIDATION_ERROR",
                statusCode: 400,
                message: "envelope est requis",
            })

            const invalid = await request(app, "POST", "/api/vault/open", {
                envelope: {...envelope, v: 2},
            })
            expect(invalid.statusCode).toBe(400)
            expect(invalid.body).toMatchObject({
                error: true,
                code: "VAULT_INVALID_ENVELOPE",
                statusCode: 400,
                message: "Unsupported vault envelope",
            })

            const wrongAad = await request(app, "POST", "/api/vault/open", {
                envelope,
                aad: "request:2",
            })
            expect(wrongAad.statusCode).toBe(422)
            expect(wrongAad.body).toMatchObject({
                error: true,
                code: "VAULT_DECRYPT_FAILED",
                statusCode: 422,
            })

            const unknownKey = await request(app, "POST", "/api/vault/open", {
                envelope: {...envelope, keyId: "other"},
            })
            expect(unknownKey.statusCode).toBe(404)
            expect(unknownKey.body).toMatchObject({
                error: true,
                code: "VAULT_KEY_NOT_FOUND",
                statusCode: 404,
            })

            const notString = await request(app, "POST", "/api/vault/seal", {plaintext: 42})
            expect(notString.statusCode).toBe(400)
            expect(notString.body.message).toBe("plaintext doit être une chaîne")

            await harness.vault.shred("default")
            const shredded = await request(app, "POST", "/api/vault/open", {envelope})
            expect(shredded.statusCode).toBe(410)
            expect(shredded.body).toMatchObject({
                error: true,
                code: "VAULT_KEY_DESTROYED",
                statusCode: 410,
            })
        })

        it("liste les clés et expose la rotation", async () => {
            const app = httpApp()

            const empty = await request(app, "GET", "/api/vault/keys")
            expect(empty.statusCode).toBe(200)
            expect(empty.body).toEqual({keys: []})

            const missingKeyId = await request(app, "POST", "/api/vault/keys/rotate", {})
            expect(missingKeyId.statusCode).toBe(400)
            expect(missingKeyId.body).toMatchObject({
                code: "VALIDATION_ERROR",
                message: "keyId est requis",
            })

            await request(app, "POST", "/api/vault/seal", {plaintext: "v1"})

            const rotated = await request(app, "POST", "/api/vault/keys/rotate", {keyId: "default"})
            expect(rotated.statusCode).toBe(200)
            expect(rotated.body.key).toMatchObject({id: "default", version: 2, status: "active"})

            const listed = await request(app, "GET", "/api/vault/keys")
            expect(listed.body.keys.map((key: any) => [key.version, key.status])).toEqual([
                [1, "retired"],
                [2, "active"],
            ])

            const unknown = await request(app, "POST", "/api/vault/keys/rotate", {keyId: "other"})
            expect(unknown.statusCode).toBe(404)
            expect(unknown.body).toMatchObject({
                error: true,
                code: "VAULT_KEY_NOT_FOUND",
                message: 'Key "other" does not exist',
            })

            const wrongMethod = await request(app, "POST", "/api/vault/keys")
            expect(wrongMethod.statusCode).toBe(405)
            expect(wrongMethod.body.allowed).toEqual(["GET"])
        })
    })
})

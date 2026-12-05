import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    LocalKmsProvider,
    MemoryVaultAdapter,
    VaultRuntime,
    createVaultKernel,
} from "@raiton/vault"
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

function createApp() {
    VaultRuntime.reset()
    const kernel = createVaultKernel(
        {capabilities: ["keys", "kms", "envelope", "audit"]},
        {adapter: new MemoryVaultAdapter(), kms: new LocalKmsProvider()},
    )
    VaultRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(VaultController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

afterEach(() => {
    VaultRuntime.reset()
})

describe("24 — module @raiton/vault", () => {
    describe("POST /api/vault/encrypt", () => {
        it("chiffre et déchiffre sans exposer le clair", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/vault/encrypt", {plaintext: "ada@example.com"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                keyAlias: "customer-pii",
                keyVersion: 1,
                algorithm: "aes-256-gcm",
                aadBound: false,
                leaked: false,
                roundtrip: true,
            })
            expect(Object.keys(reply.body).sort()).toEqual([
                "aadBound",
                "algorithm",
                "ciphertextPrefix",
                "keyAlias",
                "keyVersion",
                "leaked",
                "roundtrip",
            ])
            // Only a prefix of the base64 ciphertext is exposed, never the whole.
            expect(reply.body.ciphertextPrefix).toHaveLength(24)
        })

        it("applique un texte par défaut et lie l'AAD quand il est fourni", async () => {
            const app = createApp()
            const empty = await request(app, "POST", "/api/vault/encrypt", {})
            const bound = await request(app, "POST", "/api/vault/encrypt", {
                plaintext: "ada@example.com",
                aad: "customer-42",
            })

            expect(empty.body.roundtrip).toBe(true)
            expect(empty.body.aadBound).toBe(false)
            expect(bound.body.aadBound).toBe(true)
            expect(bound.body.roundtrip).toBe(true)
            expect(bound.body.leaked).toBe(false)
        })

        it("chiffre avec la nouvelle version de clé après rotation", async () => {
            const app = createApp()
            await request(app, "POST", "/api/vault/rotate")
            const reply = await request(app, "POST", "/api/vault/encrypt", {plaintext: "ada@example.com"})

            expect(reply.body.keyVersion).toBe(2)
            expect(reply.body.roundtrip).toBe(true)
        })
    })

    describe("POST /api/vault/aad", () => {
        it("accepte le bon AAD et refuse un AAD altéré", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/vault/aad", {})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                aadBound: true,
                correctAadRoundtrip: true,
                wrongAadRejected: true,
                wrongAadCode: "VAULT_DECRYPT_FAILED",
            })
        })

        it("utilise l'AAD fourni dans la requête", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/vault/aad", {
                plaintext: "secret-value",
                aad: "order-42",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.aadBound).toBe(true)
            expect(reply.body.correctAadRoundtrip).toBe(true)
            expect(reply.body.wrongAadCode).toBe("VAULT_DECRYPT_FAILED")
        })
    })

    describe("keys", () => {
        it("liste la clé tenant ensemencée", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/vault/keys")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                count: 1,
                keys: [{
                    alias: "customer-pii",
                    usage: "encrypt",
                    algorithm: "aes-256-gcm",
                    status: "active",
                    currentVersion: 1,
                }],
            })
        })

        it("détaille la clé par alias avec sa politique de rotation", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/vault/keys/customer-pii")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                alias: "customer-pii",
                usage: "encrypt",
                algorithm: "aes-256-gcm",
                status: "active",
                currentVersion: 1,
                rotation: {intervalDays: 90, graceDays: 7, autoRotate: false, reencrypt: false},
                versions: [{version: 1, status: "active"}],
            })
            expect(reply.body.id).toBeString()
            expect(reply.body.versions[0].createdAt).toBeString()
            // No key material is ever returned.
            expect(Object.keys(reply.body).sort()).toEqual([
                "algorithm",
                "alias",
                "currentVersion",
                "id",
                "rotation",
                "status",
                "usage",
                "versions",
            ])
        })

        it("renvoie 404 pour un alias inconnu", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/vault/keys/does-not-exist")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("VAULT_KEY_NOT_FOUND")
            expect(reply.body.code).toBe("VAULT_KEY_NOT_FOUND")
        })

        it("génère une clé de signature avec l'algorithme adapté", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/vault/keys", {
                alias: "session-token",
                usage: "sign",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                alias: "session-token",
                usage: "sign",
                algorithm: "ed25519",
                status: "active",
                currentVersion: 1,
                version: 1,
            })

            const list = await request(app, "GET", "/api/vault/keys")
            expect(list.body.count).toBe(2)
            expect(list.body.keys.map((key: any) => key.alias).sort()).toEqual(["customer-pii", "session-token"])
        })

        it("refuse un alias déjà utilisé avec 409", async () => {
            const app = createApp()
            await request(app, "POST", "/api/vault/keys", {alias: "customer-pii"})

            const reply = await request(app, "POST", "/api/vault/keys", {alias: "customer-pii"})

            expect(reply.statusCode).toBe(409)
            expect(reply.body.errorCode).toBe("VAULT_KEY_ALIAS_CONFLICT")
            const list = await request(app, "GET", "/api/vault/keys")
            expect(list.body.count).toBe(1)
        })
    })

    describe("POST /api/vault/rotate", () => {
        it("incrémente la version et garde l'ancien chiffré lisible", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/vault/rotate")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                alias: "customer-pii",
                fromVersion: 1,
                toVersion: 2,
                oldEnvelopeVersion: 1,
                newEnvelopeVersion: 2,
                oldEnvelopeStillDecrypts: true,
                status: "active",
            })
        })

        it("enchaîne les rotations et dépèce les anciennes versions", async () => {
            const app = createApp()
            const first = await request(app, "POST", "/api/vault/rotate")
            const second = await request(app, "POST", "/api/vault/rotate")

            expect(first.body.fromVersion).toBe(1)
            expect(second.body.fromVersion).toBe(2)
            expect(second.body.toVersion).toBe(3)
            expect(second.body.oldEnvelopeStillDecrypts).toBe(true)

            const key = await request(app, "GET", "/api/vault/keys/customer-pii")
            expect(key.body.currentVersion).toBe(3)
            expect(key.body.versions).toEqual([
                {version: 1, status: "deprecated", createdAt: expect.any(String)},
                {version: 2, status: "deprecated", createdAt: expect.any(String)},
                {version: 3, status: "active", createdAt: expect.any(String)},
            ])
        })
    })

    describe("GET /api/vault/audit", () => {
        it("renvoie les entrées les plus récentes d'abord, bornées par limit", async () => {
            const app = createApp()
            await request(app, "POST", "/api/vault/rotate")

            const reply = await request(app, "GET", "/api/vault/audit?limit=3")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(3)
            expect(reply.body.entries.map((entry: any) => entry.action)).toEqual([
                "key.rotate",
                "key.use.decrypt",
                "key.use.encrypt",
            ])
            expect(reply.body.entries[0].outcome).toBe("success")
            expect(reply.body.entries[0].resourceType).toBe("key")
            expect(reply.body.entries[0].keyVersion).toBe(2)
            // Newest first: timestamps are non-increasing.
            const times = reply.body.entries.map((entry: any) => Date.parse(entry.occurredAt))
            expect(times).toEqual([...times].sort((left: number, right: number) => right - left))
        })

        it("retombe sur 20 entrées pour un limit invalide", async () => {
            const app = createApp()
            await request(app, "POST", "/api/vault/rotate")

            const byDefault = await request(app, "GET", "/api/vault/audit")
            const byGarbage = await request(app, "GET", "/api/vault/audit?limit=abc")
            const byZero = await request(app, "GET", "/api/vault/audit?limit=0")

            // One rotation writes 5 entries: generate, encrypt, rotate, decrypt, encrypt.
            expect(byDefault.body.count).toBe(5)
            expect(byGarbage.body.count).toBe(5)
            expect(byZero.body.count).toBe(5)
            expect(byDefault.body.entries.map((entry: any) => entry.action)).toContain("key.generate")
            expect(byDefault.body.entries.map((entry: any) => entry.action)).toContain("key.rotate")
        })
    })

    describe("GET /api/vault/health", () => {
        it("observe un kernel neuf sans clé", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/vault/health")

            // `health` does not seed anything: the counter starts at zero.
            expect(reply.statusCode).toBe(200)
            expect(reply.body.keys).toEqual({total: 0, active: 0})
        })

        it("expose la santé du kernel vault une fois la clé créée", async () => {
            const app = createApp()
            await request(app, "GET", "/api/vault/keys")
            const reply = await request(app, "GET", "/api/vault/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toContain("envelope")
            expect(reply.body.status).toBe("healthy")
            expect(reply.body.kms).toBe("local")
            expect(reply.body.keys).toEqual({total: 1, active: 1})
            expect(reply.body.checks.every((check: any) => check.status === "pass")).toBe(true)
        })
    })
})

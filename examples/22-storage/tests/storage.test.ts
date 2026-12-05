import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    MemoryStorageAdapter,
    StorageRuntime,
    createStorageKernel,
} from "@raiton/storage"
import {StorageController} from "../source/controllers/storage.controller.ts"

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

const START = Date.parse("2026-01-01T12:00:00.000Z")
let clock = START

function createApp() {
    StorageRuntime.reset()
    clock = START
    const kernel = createStorageKernel({mode: "single"}, {
        adapter: new MemoryStorageAdapter(),
        secret: "test-storage-secret-0123456789",
        // Controllable clock: presigned expiry is a boundary worth testing.
        now: () => clock,
    })
    StorageRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(StorageController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

function sha256Hex(value: string): string {
    return new Bun.CryptoHasher("sha256").update(value).digest("hex")
}

afterEach(() => {
    StorageRuntime.reset()
})

describe("22 — module @raiton/storage", () => {
    describe("POST /api/storage/upload", () => {
        it("upload un objet privé et l'expose dans le listing", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {
                key: "docs/readme.txt",
                content: "hello raiton",
            })

            expect(upload.statusCode).toBe(200)
            expect(upload.body.status).toBe("available")
            expect(upload.body.key).toBe("docs/readme.txt")
            expect(upload.body.size).toBeGreaterThan(0)
            expect(upload.body.hash).toBeString()

            const objects = await request(app, "GET", "/api/storage/objects")
            expect(objects.statusCode).toBe(200)
            expect(objects.body.count).toBe(1)
            expect(objects.body.objects[0].key).toBe("docs/readme.txt")
        })

        it("renvoie une charge utile exacte avec un hash SHA-256 du contenu", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/upload", {
                key: "docs/exact.txt",
                content: "hello",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                bucket: "assets",
                key: "docs/exact.txt",
                size: 5,
                status: "available",
                contentType: "text/plain",
                hash: sha256Hex("hello"),
            })
            expect(Object.keys(reply.body).sort()).toEqual([
                "bucket",
                "contentType",
                "hash",
                "id",
                "key",
                "size",
                "status",
            ])
        })

        it("applique les valeurs par défaut de clé et de contenu", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/upload", {})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.key).toStartWith("notes/")
            expect(reply.body.key).toEndWith(".txt")
            expect(reply.body.hash).toBe(sha256Hex("hello storage"))
        })

        it("rejette une clé contenant un segment de traversée", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/upload", {
                key: "docs/../secret.txt",
                content: "nope",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("STORAGE_OBJECT_KEY_INVALID")
            const objects = await request(app, "GET", "/api/storage/objects")
            expect(objects.body.count).toBe(0)
        })

        it("rejette un type MIME qui ne correspond pas au contenu", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/upload", {
                key: "docs/fake.png",
                content: "not an image",
                contentType: "image/png",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("STORAGE_CONTENT_TYPE_MISMATCH")
            const objects = await request(app, "GET", "/api/storage/objects")
            expect(objects.body.count).toBe(0)
        })

        it("stocke deux objets distincts pour une clé réutilisée", async () => {
            const app = createApp()
            const first = await request(app, "POST", "/api/storage/upload", {
                key: "docs/dup.txt",
                content: "one",
            })
            const second = await request(app, "POST", "/api/storage/upload", {
                key: "docs/dup.txt",
                content: "two",
            })

            expect(second.statusCode).toBe(200)
            // Uploads are append-only: the key is not an upsert key, ids differ.
            expect(second.body.id).not.toBe(first.body.id)
            const objects = await request(app, "GET", "/api/storage/objects")
            expect(objects.body.count).toBe(2)
            expect(objects.body.objects.map((object: any) => object.key)).toEqual([
                "docs/dup.txt",
                "docs/dup.txt",
            ])
        })
    })

    describe("GET /api/storage/objects/:id", () => {
        it("relit le contenu d'un objet après upload", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {
                key: "docs/readme.txt",
                content: "hello raiton",
            })

            const reply = await request(app, "GET", `/api/storage/objects/${upload.body.id}`)

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                id: upload.body.id,
                bucket: "assets",
                key: "docs/readme.txt",
                contentType: "text/plain",
                size: 12,
                status: "available",
                hash: sha256Hex("hello raiton"),
                content: "hello raiton",
            })
        })

        it("n'expose pas le contenu d'un type non textuel", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {
                key: "docs/data.bin",
                content: "binary-ish",
                contentType: "application/octet-stream",
            })

            const reply = await request(app, "GET", `/api/storage/objects/${upload.body.id}`)

            expect(reply.statusCode).toBe(200)
            expect(reply.body.contentType).toBe("application/octet-stream")
            expect(reply.body.content).toBeNull()
        })

        it("renvoie 404 pour un objet inconnu", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/storage/objects/does-not-exist")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("STORAGE_OBJECT_NOT_FOUND")
            expect(reply.body.code).toBe("STORAGE_OBJECT_NOT_FOUND")
        })
    })

    describe("DELETE /api/storage/objects/:id", () => {
        it("supprime un objet puis refuse sa lecture", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {
                key: "docs/obsolete.txt",
                content: "to be deleted",
            })

            const removed = await request(app, "DELETE", `/api/storage/objects/${upload.body.id}`)
            expect(removed.statusCode).toBe(200)
            expect(removed.body).toEqual({
                deleted: true,
                key: "docs/obsolete.txt",
                status: "deleted",
                references: 0,
                variants: 0,
            })

            const gone = await request(app, "GET", `/api/storage/objects/${upload.body.id}`)
            expect(gone.statusCode).toBe(404)
            expect(gone.body.errorCode).toBe("STORAGE_OBJECT_NOT_FOUND")
        })

        it("est idempotent : une seconde suppression aboutit au même état", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {key: "docs/once.txt"})

            const first = await request(app, "DELETE", `/api/storage/objects/${upload.body.id}`)
            const second = await request(app, "DELETE", `/api/storage/objects/${upload.body.id}`)

            expect(second.statusCode).toBe(200)
            expect(second.body).toEqual(first.body)
        })

        it("conserve la trace de l'objet supprimé dans le listing", async () => {
            const app = createApp()
            const upload = await request(app, "POST", "/api/storage/upload", {key: "docs/trace.txt"})
            await request(app, "DELETE", `/api/storage/objects/${upload.body.id}`)

            const objects = await request(app, "GET", "/api/storage/objects")
            // The listing has no status filter: deleted objects stay visible.
            expect(objects.body.count).toBe(1)
            expect(objects.body.objects[0]).toMatchObject({
                id: upload.body.id,
                key: "docs/trace.txt",
                status: "deleted",
            })
        })

        it("renvoie 404 pour un objet inconnu", async () => {
            const app = createApp()
            const reply = await request(app, "DELETE", "/api/storage/objects/does-not-exist")

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("STORAGE_OBJECT_NOT_FOUND")
        })
    })

    describe("POST /api/storage/presign", () => {
        it("émet une URL présignée bornée", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/presign", {key: "docs/upload.txt"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.url).toStartWith("https://storage.raiton.local/assets/docs/upload.txt?token=")
            expect(reply.body.operation).toBe("put")
            expect(reply.body.maxSize).toBe(1_024)
            expect(reply.body.expiresAt).toBe("2026-01-01T12:05:00.000Z")
            // `<base64url payload>.<hmac>` — one dot, both parts non-empty.
            expect(reply.body.token.split(".")).toHaveLength(2)
            expect(reply.body.token).toContain(reply.body.url.split("token=")[1].split("&")[0].slice(0, 16))
        })

        it("émet une URL de lecture bornée avec une taille personnalisée", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/presign", {
                key: "docs/download.txt",
                operation: "get",
                maxSize: 2_048,
                ttlSeconds: 60,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.operation).toBe("get")
            expect(reply.body.key).toBe("docs/download.txt")
            // A `get` token carries no upload size bound.
            expect(reply.body.maxSize).toBeNull()
            expect(reply.body.expiresAt).toBe("2026-01-01T12:01:00.000Z")
        })

        it("rejette une URL présignée au-delà de la taille maximale", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/presign", {
                key: "docs/huge.bin",
                maxSize: 200_000_000,
            })

            expect(reply.statusCode).toBe(413)
            expect(reply.body.errorCode).toBe("STORAGE_PRESIGN_LIMIT_EXCEEDED")
        })

        it("rejette un TTL hors bornes avec STORAGE_CONFIG_INVALID", async () => {
            const app = createApp()
            const zero = await request(app, "POST", "/api/storage/presign", {key: "k.txt", ttlSeconds: 0})
            const huge = await request(app, "POST", "/api/storage/presign", {key: "k.txt", ttlSeconds: 999_999})

            expect(zero.statusCode).toBe(500)
            expect(zero.body.errorCode).toBe("STORAGE_CONFIG_INVALID")
            expect(huge.statusCode).toBe(500)
            expect(huge.body.errorCode).toBe("STORAGE_CONFIG_INVALID")
        })

        it("rejette une clé de traversée", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/presign", {key: "../escape.txt"})

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("STORAGE_OBJECT_KEY_INVALID")
        })
    })

    describe("POST /api/storage/presign/verify", () => {
        it("vérifie un jeton émis sans le consommer", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {
                key: "docs/u.txt",
                maxSize: 512,
            })

            const reply = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                bucket: "assets",
                key: "docs/u.txt",
                operation: "put",
                maxSize: 512,
                contentType: "text/plain",
                expiresAt: "2026-01-01T12:05:00.000Z",
            })

            // Verification is read-only: the same token still verifies.
            const replay = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
            })
            expect(replay.statusCode).toBe(200)
        })

        it("refuse une opération hors du périmètre du jeton", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {key: "docs/u.txt"})

            const reply = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
                operation: "get",
            })

            expect(reply.statusCode).toBe(403)
            expect(reply.body.errorCode).toBe("STORAGE_PRESIGN_SCOPE_DENIED")
        })

        it("refuse un type de contenu hors du périmètre du jeton", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {key: "docs/u.txt"})

            const reply = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
                contentType: "application/json",
            })

            expect(reply.statusCode).toBe(403)
            expect(reply.body.errorCode).toBe("STORAGE_PRESIGN_SCOPE_DENIED")
        })

        it("refuse une taille supérieure à la borne du jeton", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {
                key: "docs/u.txt",
                maxSize: 512,
            })

            const atBound = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
                size: 512,
            })
            const overBound = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
                size: 513,
            })

            // The boundary is inclusive.
            expect(atBound.statusCode).toBe(200)
            expect(overBound.statusCode).toBe(413)
            expect(overBound.body.errorCode).toBe("STORAGE_PRESIGN_LIMIT_EXCEEDED")
        })

        it("rejette un jeton altéré ou absent avec 401", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {key: "docs/u.txt"})

            const tampered = await request(app, "POST", "/api/storage/presign/verify", {
                token: `${signed.body.token.slice(0, -4)}aaaa`,
            })
            const missing = await request(app, "POST", "/api/storage/presign/verify", {})

            expect(tampered.statusCode).toBe(401)
            expect(tampered.body.errorCode).toBe("STORAGE_PRESIGN_INVALID")
            expect(missing.statusCode).toBe(401)
            expect(missing.body.errorCode).toBe("STORAGE_PRESIGN_INVALID")
        })

        it("rejette un jeton expiré avec 410 après l'échéance", async () => {
            const app = createApp()
            const signed = await request(app, "POST", "/api/storage/presign", {
                key: "docs/u.txt",
                ttlSeconds: 60,
            })

            clock += 60_000
            const atEdge = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
            })
            clock += 1
            const expired = await request(app, "POST", "/api/storage/presign/verify", {
                token: signed.body.token,
            })

            // `expiresAt <= now` is expired: the exact deadline already fails.
            expect(atEdge.statusCode).toBe(410)
            expect(atEdge.body.errorCode).toBe("STORAGE_PRESIGN_EXPIRED")
            expect(expired.statusCode).toBe(410)
            expect(expired.body.errorCode).toBe("STORAGE_PRESIGN_EXPIRED")
        })
    })

    describe("quotas", () => {
        it("applique un quota d'objets et expose l'usage", async () => {
            const app = createApp()
            const quota = await request(app, "POST", "/api/storage/quotas", {
                maxObjects: 1,
            })
            expect(quota.statusCode).toBe(200)
            expect(quota.body.maxObjects).toBe(1)

            const first = await request(app, "POST", "/api/storage/upload", {
                key: "docs/first.txt",
                content: "first",
            })
            expect(first.statusCode).toBe(200)

            const second = await request(app, "POST", "/api/storage/upload", {
                key: "docs/second.txt",
                content: "second",
            })
            expect(second.statusCode).toBe(429)
            expect(second.body.errorCode).toBe("STORAGE_QUOTA_EXCEEDED")

            const quotas = await request(app, "GET", "/api/storage/quotas")
            expect(quotas.statusCode).toBe(200)
            expect(quotas.body.count).toBe(1)
            expect(quotas.body.usage.objects).toBe(1)
        })

        it("applique le quota d'octets à la borne exacte", async () => {
            const app = createApp()
            await request(app, "POST", "/api/storage/quotas", {maxBytes: 4, maxObjects: 0})

            const over = await request(app, "POST", "/api/storage/upload", {
                key: "b/over.txt",
                content: "12345",
            })
            expect(over.statusCode).toBe(429)
            expect(over.body.errorCode).toBe("STORAGE_QUOTA_EXCEEDED")

            const exact = await request(app, "POST", "/api/storage/upload", {
                key: "b/exact.txt",
                content: "1234",
            })
            expect(exact.statusCode).toBe(200)

            const usage = await request(app, "GET", "/api/storage/quotas")
            expect(usage.body.usage.bytes).toBe(4)
            expect(usage.body.usage.objects).toBe(1)
        })

        it("refuse un quota sans dimension positive", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/storage/quotas", {
                maxBytes: 0,
                maxObjects: 0,
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("STORAGE_QUOTA_INVALID")
        })
    })

    describe("GET /api/storage/health", () => {
        it("expose la santé du kernel storage", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/storage/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toContain("presigned")
            expect(reply.body.status).toBe("healthy")
            expect(reply.body.counts.objects).toBe(0)
            expect(reply.body.checks.every((check: any) => check.status === "pass")).toBe(true)
        })
    })
})

import {Body, Controllable, Delete, Get, HttpException, HttpStatus, Param, Post} from "raiton/framework"
import {StorageRuntime, type StorageError} from "@raiton/storage"
import {ensureBucket} from "../storage/bucket.ts"

interface UploadBody {
    key?: string
    content?: string
    contentType?: string
}

interface PresignBody {
    key?: string
    operation?: "put" | "get"
    maxSize?: number
    ttlSeconds?: number
}

interface PresignVerifyBody {
    token?: string
    operation?: "put" | "get"
    size?: number
    contentType?: string
}

interface QuotaBody {
    maxBytes?: number
    maxObjects?: number
}

const TEXT_CONTENT_TYPES = ["text/plain", "application/json", "text/markdown"]

function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as StorageError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

@Controllable("/storage")
export class StorageController {
    @Post("/upload")
    async upload(@Body() body: UploadBody) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        const key = body.key?.trim() || `notes/${crypto.randomUUID()}.txt`
        const content = body.content?.trim() || "hello storage"

        try {
            const object = await kernel.uploads.finalizeUpload({
                bucket: "assets",
                key,
                body: new TextEncoder().encode(content),
                contentType: body.contentType?.trim() || "text/plain",
                tenantId: "demo",
            })

            return {
                id: object.id,
                bucket: object.bucket,
                key: object.key,
                size: object.size,
                status: object.status,
                hash: object.hash,
                contentType: object.contentType,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Reads an object back through the download path. `uploads.getObject()`
     * re-checks tenant, status and quotas, so a deleted or quarantined object
     * cannot be served even when its bytes are still in the provider.
     */
    @Get("/objects/:id")
    async object(@Param("id") id: string) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        try {
            const result = await kernel.uploads.getObject({
                objectId: id,
                tenantId: "demo",
                download: true,
            })
            const object = result.object
            const body = result.body

            return {
                id: object.id,
                bucket: object.bucket,
                key: object.key,
                contentType: object.contentType,
                size: object.size,
                status: object.status,
                hash: object.hash,
                content: body && TEXT_CONTENT_TYPES.includes(object.contentType)
                    ? new TextDecoder().decode(body)
                    : null,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Delete("/objects/:id")
    async remove(@Param("id") id: string) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        try {
            const result = await kernel.uploads.deleteObject({
                objectId: id,
                tenantId: "demo",
                actor: {tenantId: "demo", actorId: "example"},
            })

            return {
                deleted: result.deleted,
                key: result.object?.key ?? null,
                status: result.object?.status ?? null,
                references: result.references,
                variants: result.variants,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Post("/presign")
    async presign(@Body() body: PresignBody) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        try {
            const signed = await kernel.presigned.issue({
                bucket: "assets",
                key: body.key?.trim() || "upload.txt",
                operation: body.operation ?? "put",
                contentType: "text/plain",
                maxSize: body.maxSize ?? 1_024,
                ttlSeconds: body.ttlSeconds ?? 300,
                tenantId: "demo",
            })

            return {
                id: signed.id,
                url: signed.url,
                token: signed.token,
                key: signed.key,
                operation: signed.operation,
                expiresAt: signed.expiresAt,
                maxSize: signed.maxSize ?? null,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Verifies a presigned token without consuming it. The signature, the
     * expiry, the tenant, the operation, the content type and the size bound
     * are all re-checked, so this is the endpoint an upload gateway calls
     * before accepting bytes.
     */
    @Post("/presign/verify")
    async verifyPresign(@Body() body: PresignVerifyBody) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        try {
            const payload = kernel.presigned.verify(body.token?.trim() ?? "", {
                operation: body.operation,
                tenantId: "demo",
                size: body.size,
                contentType: body.contentType,
            })

            return {
                bucket: payload.bucket,
                key: payload.key,
                operation: payload.operation,
                maxSize: payload.maxSize ?? null,
                contentType: payload.contentType ?? null,
                expiresAt: payload.expiresAt,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/objects")
    async objects() {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        const objects = await kernel.uploads.listObjects({bucket: "assets", tenantId: "demo"})
        return {
            count: objects.length,
            objects: objects.map(object => ({
                id: object.id,
                key: object.key,
                size: object.size,
                status: object.status,
            })),
        }
    }

    /**
     * Declares an explicit bucket quota so the next upload can be refused with
     * 429 instead of filling the provider. At least one dimension must be
     * positive; the module rejects an all-zero quota.
     */
    @Post("/quotas")
    async declareQuota(@Body() body: QuotaBody) {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        try {
            const quota = await kernel.quotas.declare({
                tenantId: "demo",
                bucket: "assets",
                scope: "bucket",
                maxBytes: body.maxBytes ?? 0,
                maxObjects: body.maxObjects ?? 10,
                enforce: true,
            })

            return {
                id: quota.id,
                scope: quota.scope,
                bucket: quota.bucket,
                maxBytes: quota.maxBytes,
                maxObjects: quota.maxObjects,
                enforce: quota.enforce,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/quotas")
    async quotas() {
        const kernel = StorageRuntime.require()
        await ensureBucket(kernel)

        const quotas = await kernel.quotas.list({tenantId: "demo", bucket: "assets"})
        const usage = await kernel.quotas.usage("demo", "assets")

        return {
            count: quotas.length,
            usage: {
                bytes: usage.bytes,
                objects: usage.objects,
                bandwidthBytes: usage.bandwidthBytes,
            },
            quotas: quotas.map(quota => ({
                id: quota.id,
                scope: quota.scope,
                maxBytes: quota.maxBytes,
                maxObjects: quota.maxObjects,
                enforce: quota.enforce,
            })),
        }
    }

    @Get("/health")
    async health() {
        return StorageRuntime.require().health()
    }
}

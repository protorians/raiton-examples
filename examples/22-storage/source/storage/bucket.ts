import type {StorageKernel} from "@raiton/storage"

const buckets = new WeakSet<StorageKernel>()

/**
 * Declares the demo bucket once per kernel. Declaring twice would return a
 * conflict, so the WeakSet guard keeps repeated controller calls idempotent.
 */
export async function ensureBucket(kernel: StorageKernel): Promise<void> {
    if (buckets.has(kernel)) return
    await kernel.buckets.declare({name: "assets", access: "private", tenantId: "demo"})
    buckets.add(kernel)
}

import {
    Body,
    Controllable,
    HttpException,
    HttpStatus,
    Post,
} from "raiton/framework"
import {QueueManager} from "raiton/core"
import type {ReceiptEmailPayload} from "../jobs/job.types.ts"

/**
 * Second producer on the `emails` queue: it enqueues `send-receipt`, which is
 * handled by the same `EmailProcessor` as `send-welcome`.
 *
 * The stable `jobId` makes the endpoint idempotent per user. Re-posting the
 * same `userId` returns the existing job — even a completed one — instead of
 * sending a second receipt.
 */
@Controllable("/receipts")
export class ReceiptsController {
    @Post("/")
    async create(@Body() input: Partial<ReceiptEmailPayload> = {}) {
        const userId = String(input.userId ?? "").trim() || "user_demo"
        const email = String(input.email ?? "").trim()
        const amount = Number(input.amount ?? 0)

        if (!email || !Number.isFinite(amount) || amount <= 0) {
            throw new HttpException(
                "`email` et `amount` (> 0) sont requis",
                HttpStatus.BAD_REQUEST,
                "RECEIPT_INVALID",
            )
        }

        const payload: ReceiptEmailPayload = {userId, email, amount}
        const job = await QueueManager.current.service("emails").add("send-receipt", payload, {
            jobId: `receipt:${userId}`,
            attempts: 2,
            backoff: {type: "fixed", delay: 10},
        })

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: {id: job.id, name: job.name, queue: job.queue, status: job.status},
        }
    }
}

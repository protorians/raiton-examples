import {Controllable, Get, HttpException, HttpStatus, Inject, Query} from "raiton/framework"
import {AuditService} from "../tasks/audit.service.ts"

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

@Controllable("/audit")
export class AuditController {
    constructor(@Inject(AuditService) private readonly audit: AuditService) {
    }

    /**
     * `GET /api/audit?limit=5`
     *
     * `limit` is validated at the edge. Silently clamping an invalid value
     * would hide client bugs, so only an in-range integer is accepted.
     */
    @Get("/")
    list(@Query("limit") limit?: string) {
        let size = DEFAULT_LIMIT

        if (limit !== undefined) {
            const parsed = Number.parseInt(limit, 10)
            if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
                throw new HttpException(
                    `limit doit être un entier entre 1 et ${MAX_LIMIT}`,
                    HttpStatus.BAD_REQUEST,
                    "INVALID_AUDIT_LIMIT",
                )
            }
            size = parsed
        }

        return {
            entries: this.audit.recent.slice(0, size),
            total: this.audit.total,
        }
    }
}

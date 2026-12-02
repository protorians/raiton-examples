import {Controllable, Get, Inject} from "raiton/framework"
import {AuditService} from "../tasks/audit.service.ts"

@Controllable("/audit")
export class AuditController {
    constructor(@Inject(AuditService) private readonly audit: AuditService) {
    }

    @Get("/")
    list() {
        return {entries: this.audit.recent}
    }
}

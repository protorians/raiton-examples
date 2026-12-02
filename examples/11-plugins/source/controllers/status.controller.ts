import {Controllable, Get} from "raiton/framework"

@Controllable("/status")
export class StatusController {
    private readonly startedAt = Date.now()

    @Get("/")
    status() {
        return {
            status: "ok",
            uptimeMs: Date.now() - this.startedAt,
            plugins: ["telemetry", "analytics", "internal"],
        }
    }
}

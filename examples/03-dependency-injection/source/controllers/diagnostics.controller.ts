import {Application} from "raiton/core"
import {Controllable, Get, Inject} from "raiton/framework"
import {RequestStampService} from "../tasks/request-stamp.service.ts"
import {TasksRepository} from "../tasks/tasks.repository.ts"

/**
 * Read-only diagnostics controller.
 *
 * It demonstrates the difference between the two container lifetimes without
 * mutating any business state.
 */
@Controllable("/diagnostics")
export class DiagnosticsController {
    constructor(@Inject(TasksRepository) private readonly repository: TasksRepository) {
    }

    /**
     * `GET /api/diagnostics/lifetimes`
     *
     * Resolving the same singleton twice returns the same object; resolving a
     * transient twice returns two different instances, even within one
     * request.
     */
    @Get("/lifetimes")
    lifetimes() {
        const firstStamp = Application.container.resolve(RequestStampService)
        const secondStamp = Application.container.resolve(RequestStampService)
        const repositoryAgain = Application.container.resolve(TasksRepository)

        return {
            singleton: {
                sameInstance: this.repository === repositoryAgain,
                mounted: this.repository.mounted,
                initializedAt: this.repository.initializedAt?.toISOString() ?? null,
                lifecycle: this.repository.lifecycle,
            },
            transient: {
                sameInstance: firstStamp === secondStamp,
                first: firstStamp.id,
                second: secondStamp.id,
            },
        }
    }
}

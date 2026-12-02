import {
    Body,
    Controllable,
    HttpStatus,
    Inject,
    Post,
} from "raiton/framework"
import type {SignupInput} from "../jobs/job.types.ts"
import {SignupService} from "../jobs/signup.service.ts"

@Controllable("/signups")
export class SignupsController {
    constructor(@Inject(SignupService) private readonly signups: SignupService) {
    }

    @Post("/")
    async create(@Body() input: SignupInput = {}) {
        const result = await this.signups.signup(input)

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: {
                userId: result.userId,
                email: result.email,
                name: result.name,
                job: {
                    id: result.job.id,
                    name: result.job.name,
                    queue: result.job.queue,
                    status: result.job.status,
                },
            },
        }
    }
}

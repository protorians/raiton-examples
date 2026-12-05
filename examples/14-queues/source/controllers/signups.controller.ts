import {
    Body,
    Controllable,
    HttpException,
    HttpStatus,
    Inject,
    Post,
} from "raiton/framework"
import type {SignupInput} from "../jobs/job.types.ts"
import {SignupService} from "../jobs/signup.service.ts"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NAME_MIN = 2
const NAME_MAX = 80

/**
 * Signup producer. Input validation lives here so `SignupService` stays a plain
 * producer: an undeliverable address or an empty name is rejected before any
 * job is enqueued, and the queue never stores unusable payloads.
 */
@Controllable("/signups")
export class SignupsController {
    constructor(@Inject(SignupService) private readonly signups: SignupService) {
    }

    @Post("/")
    async create(@Body() input: SignupInput = {}) {
        const email = String(input.email ?? "").trim()
        const name = String(input.name ?? "").trim()

        if (!EMAIL_PATTERN.test(email) || name.length < NAME_MIN || name.length > NAME_MAX) {
            throw new HttpException(
                `\`email\` (adresse valide) et \`name\` (${NAME_MIN} à ${NAME_MAX} caractères) sont requis`,
                HttpStatus.BAD_REQUEST,
                "SIGNUP_INVALID",
            )
        }

        const result = await this.signups.signup({email, name})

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

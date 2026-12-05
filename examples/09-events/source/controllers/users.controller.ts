import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Post,
} from "raiton/framework"
import {UserRegistered, type UserRegisteredPayload} from "../events/user-registered.event.ts"
import type {RegisterUserBody} from "../users/user.types.ts"
import {UsersService} from "../users/users.service.ts"

@Controllable("/users")
export class UsersController {
    constructor(@Inject(UsersService) private readonly users: UsersService) {
    }

    @Get("/")
    list() {
        return {users: this.users.list()}
    }

    @Get("/:id")
    getOne(@Param("id") id: string) {
        const user = this.users.find(id)
        if (!user) {
            throw new HttpException("Utilisateur introuvable", HttpStatus.NOT_FOUND, "USER_NOT_FOUND")
        }
        return user
    }

    /**
     * `GET /api/users/:id/timeline`
     *
     * The timeline is a read projection: every entry was written by a
     * subscriber, never by the controller. Keeping a dedicated route makes the
     * causal chain easy to inspect without transferring the whole user.
     */
    @Get("/:id/timeline")
    timeline(@Param("id") id: string) {
        const user = this.users.find(id)
        if (!user) {
            throw new HttpException("Utilisateur introuvable", HttpStatus.NOT_FOUND, "USER_NOT_FOUND")
        }
        return {userId: user.id, timeline: user.timeline}
    }

    /**
     * `POST /api/users/:id/welcome-email`
     *
     * Manual replay for a support flow. The deterministic event id makes the
     * endpoint idempotent: retrying it cannot append a second timeline entry.
     * The response is `202` because the subscriber handles the event
     * asynchronously.
     */
    @Post("/:id/welcome-email")
    async replayWelcomeEmail(@Param("id") id: string) {
        const result = await this.users.requestWelcomeEmail(id)
        if (!result) {
            throw new HttpException("Utilisateur introuvable", HttpStatus.NOT_FOUND, "USER_NOT_FOUND")
        }

        return {
            statusCode: HttpStatus.ACCEPTED,
            data: {
                userId: result.user.id,
                event: {
                    id: result.event.id,
                    name: result.event.name,
                    version: result.event.version,
                    transport: result.event.transport,
                },
            },
        }
    }

    @Post("/")
    async create(@Body() input: RegisterUserBody = {}) {
        // Le contrat d'événement est la source de vérité de validation.
        const candidate = {
            userId: crypto.randomUUID(),
            email: input.email,
            name: input.name,
            plan: input.plan ?? "free",
        }

        const validation = await UserRegistered.validate(candidate)
        if (!validation.success) {
            const details = validation.issues
                .map((issue) => `${issue.path || "body"}: ${issue.message}`)
                .join("; ")
            throw new HttpException(
                `Payload invalide (${details})`,
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
            )
        }

        const payload = validation.value as UserRegisteredPayload

        // Uniqueness is an application rule, not an event rule: the contract is
        // satisfied, but publishing would create a second identity for the same
        // inbox. The check happens before `register`, so no event is emitted and
        // the existing projection stays untouched.
        const existing = this.users.findByEmail(payload.email)
        if (existing) {
            throw new HttpException(
                `Email déjà utilisé : ${payload.email}`,
                HttpStatus.CONFLICT,
                "EMAIL_ALREADY_REGISTERED",
            )
        }

        const result = await this.users.register(payload)
        return {
            statusCode: HttpStatus.CREATED,
            data: result.user,
            event: {
                id: result.event.id,
                name: result.event.name,
                version: result.event.version,
                transport: result.event.transport,
            },
        }
    }
}

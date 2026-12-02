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

        const result = await this.users.register(
            validation.value as UserRegisteredPayload,
        )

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

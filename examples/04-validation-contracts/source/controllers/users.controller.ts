import {
    Body,
    Controllable,
    Delete,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Patch,
    Post,
    Put,
    Query,
} from "raiton/framework"
import {Example, Input, Output} from "raiton/contracts"
import {
    CreateUserSchema,
    ReplaceUserSchema,
    UpdateUserSchema,
    UserIdParamsSchema,
    UserListQuerySchema,
    UserListSchema,
    UserSchema,
    type CreateUser,
    type ReplaceUser,
    type UpdateUser,
    type User,
} from "../users/user.contract.ts"

@Controllable("/users")
export class UsersController {
    private readonly users = new Map<string, User>()

    constructor() {
        const seed: User = {
            id: crypto.randomUUID(),
            email: "ada@example.com",
            name: "Ada Lovelace",
            role: "admin",
            createdAt: new Date().toISOString(),
        }
        this.users.set(seed.id, seed)
    }

    /**
     * `GET /api/users?role=member&q=grace&email=grace@example.com`
     *
     * The query contract rejects an unknown role, an empty `q` or a malformed
     * `email` before the handler runs. Filters compose: `email` is an exact,
     * case-insensitive match while `q` is a substring search.
     */
    @Get("/")
    @Input({query: UserListQuerySchema})
    @Output(UserListSchema)
    list(
        @Query("role") role?: string,
        @Query("q") q?: string,
        @Query("email") email?: string,
    ): User[] {
        const needle = q?.trim().toLowerCase()
        const address = email?.trim().toLowerCase()

        return [...this.users.values()].filter((user) => {
            if (role && user.role !== role) return false
            if (address && user.email.toLowerCase() !== address) return false
            if (needle && !user.name.toLowerCase().includes(needle)
                && !user.email.toLowerCase().includes(needle)) return false
            return true
        })
    }

    @Get("/:id")
    @Input({params: UserIdParamsSchema})
    @Output(UserSchema)
    getOne(@Param("id") id: string): User {
        return this.find(id)
    }

    @Post("/")
    @Input(CreateUserSchema)
    @Output(UserSchema)
    @Example({
        name: "create",
        body: {email: "grace@example.com", name: "Grace Hopper", age: 30},
        expectedStatus: 201,
    })
    create(@Body() input: CreateUser) {
        const user: User = {
            id: crypto.randomUUID(),
            email: input.email,
            name: input.name,
            role: "member",
            createdAt: new Date().toISOString(),
        }

        this.users.set(user.id, user)
        return {statusCode: HttpStatus.CREATED, data: user}
    }

    @Patch("/:id")
    @Input({params: UserIdParamsSchema, body: UpdateUserSchema})
    @Output(UserSchema)
    update(@Param("id") id: string, @Body() input: UpdateUser): User {
        const current = this.find(id)
        const updated: User = {
            id: current.id,
            email: typeof input.email === "string" ? input.email : current.email,
            name: typeof input.name === "string" ? input.name : current.name,
            role: current.role,
            createdAt: current.createdAt,
        }

        this.users.set(id, updated)
        return updated
    }

    /**
     * `PUT /api/users/:id`
     *
     * Full replacement: both fields are required and unknown properties are
     * rejected by the contract. That is the main behavioural difference with
     * `PATCH`, which only writes the keys that were sent.
     */
    @Put("/:id")
    @Input({params: UserIdParamsSchema, body: ReplaceUserSchema})
    @Output(UserSchema)
    replace(@Param("id") id: string, @Body() input: ReplaceUser): User {
        const current = this.find(id)
        const updated: User = {
            ...current,
            email: input.email,
            name: input.name,
        }

        this.users.set(id, updated)
        return updated
    }

    /**
     * `POST /api/users/:id/promote`
     *
     * The input is valid but the state transition is not: an admin cannot be
     * promoted twice, so the endpoint returns `409` with a stable code.
     */
    @Post("/:id/promote")
    @Input({params: UserIdParamsSchema})
    @Output(UserSchema)
    promote(@Param("id") id: string): User {
        const current = this.find(id)

        if (current.role === "admin") {
            throw new HttpException(
                "L'utilisateur est déjà administrateur",
                HttpStatus.CONFLICT,
                "ALREADY_ADMIN",
            )
        }

        const updated: User = {...current, role: "admin"}
        this.users.set(id, updated)
        return updated
    }

    /**
     * `DELETE /api/users/:id`
     *
     * The params contract runs first: a malformed UUID is a `400`, while a
     * well-formed but unknown UUID is a `404`.
     */
    @Delete("/:id")
    @Input({params: UserIdParamsSchema})
    remove(@Param("id") id: string) {
        if (!this.users.delete(id)) {
            throw this.notFound()
        }

        return {statusCode: HttpStatus.NO_CONTENT}
    }

    private find(id: string): User {
        const user = this.users.get(id)
        if (!user) throw this.notFound()
        return user
    }

    private notFound(): HttpException {
        return new HttpException("Utilisateur introuvable", HttpStatus.NOT_FOUND, "USER_NOT_FOUND")
    }
}

import {
    Body,
    Controllable,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Patch,
    Post,
} from "raiton/framework"
import {Example, Input, Output} from "raiton/contracts"
import {
    CreateUserSchema,
    UpdateUserSchema,
    UserIdParamsSchema,
    UserListSchema,
    UserSchema,
    type CreateUser,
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

    @Get("/")
    @Output(UserListSchema)
    list(): User[] {
        return [...this.users.values()]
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

    private find(id: string): User {
        const user = this.users.get(id)
        if (!user) {
            throw new HttpException("Utilisateur introuvable", HttpStatus.NOT_FOUND, "USER_NOT_FOUND")
        }
        return user
    }
}

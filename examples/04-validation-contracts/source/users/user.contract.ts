import {t, type Infer} from "raiton/contracts"

/**
 * Un contrat décrit une seule fois :
 * - la validation runtime (@Input / @Output) ;
 * - le type TypeScript (Infer) ;
 * - le schéma OpenAPI et les exemples du manifeste.
 *
 * Les contraintes utilisent les options JSON Schema (`format`, `minLength`,
 * `minimum`) pour rester sérialisables et inférer des types propres.
 */
export const UserSchema = t.object({
    id: t.string({format: "uuid"}),
    email: t.string({format: "email"}),
    name: t.string({minLength: 2, maxLength: 80}),
    role: t.union([t.literal("admin"), t.literal("member")]),
    createdAt: t.string(),
})

export type User = Infer<typeof UserSchema>

export const CreateUserSchema = t.object({
    email: t.string({format: "email"}),
    name: t.string({minLength: 2, maxLength: 80}),
    age: t.optional(t.integer({minimum: 18})),
})

export type CreateUser = Infer<typeof CreateUserSchema>

export const UpdateUserSchema = t.object({
    email: t.optional(t.string({format: "email"})),
    name: t.optional(t.string({minLength: 2, maxLength: 80})),
})

export type UpdateUser = Infer<typeof UpdateUserSchema>

export const UserListSchema = t.array(UserSchema)

export const UserIdParamsSchema = t.object({
    id: t.string({format: "uuid"}),
})

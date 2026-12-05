import {t, type Infer} from "raiton/contracts"

/**
 * A contract is declared once and drives three concerns:
 * - runtime validation (`@Input` / `@Output`);
 * - the TypeScript type (`Infer`);
 * - the OpenAPI schema and manifest examples.
 *
 * Constraints use JSON Schema options (`format`, `minLength`, `minimum`) so
 * they stay serialisable and infer clean types.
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

/**
 * `additionalProperties: false` turns typos into validation errors. It is
 * deliberately limited to the replacement contract so the permissive `PATCH`
 * example stays permissive.
 */
export const ReplaceUserSchema = t.object({
    email: t.string({format: "email"}),
    name: t.string({minLength: 2, maxLength: 80}),
}, {additionalProperties: false})

export type ReplaceUser = Infer<typeof ReplaceUserSchema>

/**
 * Query strings are never coerced: `role` must be the exact string `admin` or
 * `member`, `q` must be a non-empty string when present, and `email` must be a
 * well-formed address. The `format` constraint is validated like the body, so
 * a typo in the query string is a `query.email` issue, not an empty result.
 */
export const UserListQuerySchema = t.object({
    role: t.optional(t.union([t.literal("admin"), t.literal("member")])),
    q: t.optional(t.string({minLength: 1, maxLength: 40})),
    email: t.optional(t.string({format: "email"})),
})

export type UserListQuery = Infer<typeof UserListQuerySchema>

export const UserListSchema = t.array(UserSchema)

export const UserIdParamsSchema = t.object({
    id: t.string({format: "uuid"}),
})

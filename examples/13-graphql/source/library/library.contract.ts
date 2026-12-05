import {t, type Infer} from "raiton/contracts"

/**
 * Contrats TypeBox titrés. Le titre devient le nom du type GraphQL dans le
 * SDL ; les mêmes schémas valident les arguments et les entrées.
 *
 * On évite `defineType()` ici : dans la version bêta épinglée, le registre
 * pré-enregistre le type puis écrase sa déclaration SDL par son seul nom.
 * Un schéma titré référencé par une opération produit le bon SDL.
 */
export const bookSchema = t.object({
    id: t.string({format: "uuid"}),
    title: t.string({minLength: 1, maxLength: 120}),
    year: t.integer({minimum: 0}),
    authorId: t.string({format: "uuid"}),
}, {title: "Book"})

export const authorSchema = t.object({
    id: t.string({format: "uuid"}),
    name: t.string({minLength: 2}),
    country: t.string(),
}, {title: "Author"})

export const createBookSchema = t.object({
    title: t.string({minLength: 1, maxLength: 120}),
    year: t.integer({minimum: 0}),
    authorId: t.string({format: "uuid"}),
}, {title: "CreateBookInput"})

/**
 * Partial update contract: every field is optional, but an empty input is
 * still valid TypeBox-wise. The resolver decides what an empty patch means.
 */
export const updateBookSchema = t.object({
    title: t.optional(t.string({minLength: 1, maxLength: 120})),
    year: t.optional(t.integer({minimum: 0})),
    authorId: t.optional(t.string({format: "uuid"})),
}, {title: "UpdateBookInput"})

export type Book = Infer<typeof bookSchema>
export type Author = Infer<typeof authorSchema>
export type CreateBook = Infer<typeof createBookSchema>

/**
 * `Infer` collapses `t.optional(...)` object properties to `unknown` in the
 * pinned TypeBox beta. The explicit type keeps the resolver strongly typed
 * while the schema still drives runtime validation and the SDL.
 */
export type UpdateBook = {
    title?: string
    year?: number
    authorId?: string
}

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

export type Book = Infer<typeof bookSchema>
export type Author = Infer<typeof authorSchema>
export type CreateBook = Infer<typeof createBookSchema>

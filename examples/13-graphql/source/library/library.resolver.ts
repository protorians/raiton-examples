import {Inject} from "raiton/framework"
import {
    Arg,
    Mutation,
    Query,
    Resolver,
} from "raiton/graphql"
import {GraphQLError} from "raiton/core"
import {t} from "raiton/contracts"
import {
    authorSchema,
    bookSchema,
    createBookSchema,
    updateBookSchema,
    type CreateBook,
    type UpdateBook,
} from "../library/library.contract.ts"
import {LibraryError, LibraryService} from "../library/library.service.ts"

/**
 * Resolver découvert par le scan (`*.resolver.ts`). Les décorateurs
 * `@Query`, `@Mutation` et `@Arg` enregistrent les opérations et leurs schémas
 * TypeBox dans le registre GraphQL.
 *
 * Le schéma est la source de vérité : un argument invalide est rejeté avant
 * l'exécution du handler avec `extensions.code = "VALIDATION_ERROR"`.
 */
@Resolver("Library")
export class LibraryResolver {
    constructor(@Inject(LibraryService) private readonly library: LibraryService) {
    }

    @Query("books", {
        result: t.array(bookSchema),
        description: "Liste les livres, avec recherche et limite optionnelles",
    })
    books(
        @Arg("search", t.optional(t.string()), {
            description: "Filtre sur le titre",
            required: false,
        }) search?: string,
        @Arg("limit", t.optional(t.integer({minimum: 1, maximum: 50})), {
            description: "Nombre maximum de livres",
            required: false,
            defaultValue: 10,
        }) limit?: number,
    ) {
        return this.library.list(search, limit)
    }

    @Query("book", {
        result: bookSchema,
        description: "Retourne un livre par identifiant",
    })
    book(
        @Arg("id", t.string({format: "uuid"}), {description: "Identifiant du livre"}) id: string,
    ) {
        return this.library.getBook(id) ?? null
    }

    @Query("author", {
        result: authorSchema,
        description: "Retourne un auteur par identifiant",
    })
    author(
        @Arg("id", t.string({format: "uuid"}), {description: "Identifiant de l'auteur"}) id: string,
    ) {
        return this.library.getAuthor(id) ?? null
    }

    /**
     * `booksByAuthor` is a filter, not a lookup: an existing author without
     * books and an unknown author both return `[]`. Only a malformed id is an
     * error, and it is rejected before this handler runs.
     */
    @Query("booksByAuthor", {
        result: t.array(bookSchema),
        description: "Liste les livres d'un auteur, avec une limite optionnelle",
    })
    booksByAuthor(
        @Arg("authorId", t.string({format: "uuid"}), {description: "Identifiant de l'auteur"}) authorId: string,
        @Arg("limit", t.optional(t.integer({minimum: 1, maximum: 50})), {
            description: "Nombre maximum de livres",
            required: false,
            defaultValue: 10,
        }) limit?: number,
    ) {
        return this.library.listByAuthor(authorId, limit)
    }

    /**
     * Creation maps the same two domain failures as `updateBook`:
     * `AUTHOR_NOT_FOUND` (404) for a dangling author and `BOOK_ALREADY_EXISTS`
     * (409) for a title already present in the catalog. Any other exception
     * still surfaces as the generic `INTERNAL_SERVER_ERROR`.
     */
    @Mutation("createBook", {
        result: bookSchema,
        description: "Crée un livre pour un auteur existant",
    })
    createBook(
        @Arg("input", createBookSchema, {description: "Champs du livre"}) input: CreateBook,
    ) {
        try {
            return this.library.create(input)
        } catch (error) {
            throw toGraphQLError(error)
        }
    }

    /**
     * Partial update. The resolver maps domain failures to stable GraphQL
     * codes: clients get `BOOK_NOT_FOUND` or `AUTHOR_NOT_FOUND` instead of the
     * generic `INTERNAL_SERVER_ERROR` used for unexpected exceptions.
     */
    @Mutation("updateBook", {
        result: bookSchema,
        description: "Met à jour partiellement un livre existant",
    })
    updateBook(
        @Arg("id", t.string({format: "uuid"}), {description: "Identifiant du livre"}) id: string,
        @Arg("input", updateBookSchema, {description: "Champs à mettre à jour"}) input: UpdateBook,
    ) {
        const book = this.library.getBook(id)
        if (!book) {
            throw new GraphQLError("BOOK_NOT_FOUND", `Livre introuvable : ${id}`, 404)
        }

        try {
            return this.library.update(book, input)
        } catch (error) {
            throw toGraphQLError(error)
        }
    }

    @Mutation("deleteBook", {
        result: bookSchema,
        description: "Supprime un livre et retourne sa dernière représentation",
    })
    deleteBook(
        @Arg("id", t.string({format: "uuid"}), {description: "Identifiant du livre"}) id: string,
    ) {
        const removed = this.library.remove(id)
        if (!removed) {
            throw new GraphQLError("BOOK_NOT_FOUND", `Livre introuvable : ${id}`, 404)
        }
        return removed
    }
}

/**
 * Traduit une erreur de domaine typée en code GraphQL stable. Les autres
 * exceptions sont relancées telles quelles : le moteur les rapporte alors en
 * `INTERNAL_SERVER_ERROR`.
 */
function toGraphQLError(error: unknown): GraphQLError {
    if (error instanceof LibraryError) {
        const status = error.code === "BOOK_ALREADY_EXISTS" ? 409 : 404
        return new GraphQLError(error.code, error.message, status)
    }
    throw error
}

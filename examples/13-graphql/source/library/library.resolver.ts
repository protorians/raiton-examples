import {Inject} from "raiton/framework"
import {
    Arg,
    Mutation,
    Query,
    Resolver,
} from "raiton/graphql"
import {t} from "raiton/contracts"
import {
    authorSchema,
    bookSchema,
    createBookSchema,
    type CreateBook,
} from "../library/library.contract.ts"
import {LibraryService} from "../library/library.service.ts"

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

    @Mutation("createBook", {
        result: bookSchema,
        description: "Crée un livre pour un auteur existant",
    })
    createBook(
        @Arg("input", createBookSchema, {description: "Champs du livre"}) input: CreateBook,
    ) {
        return this.library.create(input)
    }
}

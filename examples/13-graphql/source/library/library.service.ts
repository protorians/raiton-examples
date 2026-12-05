import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Author, Book, CreateBook, UpdateBook} from "./library.contract.ts"

export const AUTHOR_ADA = "11111111-1111-4111-8111-111111111111"
export const AUTHOR_GRACE = "22222222-2222-4222-8222-222222222222"

export const BOOK_DUNE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
export const BOOK_FOUNDATION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

/**
 * Erreur de domaine typée : le resolver la traduit en `GraphQLError` avec un
 * code stable (`AUTHOR_NOT_FOUND`, `BOOK_ALREADY_EXISTS`) au lieu de laisser
 * fuiter une exception générique en `INTERNAL_SERVER_ERROR`.
 */
export class LibraryError extends Error {
    constructor(
        public readonly code: "AUTHOR_NOT_FOUND" | "BOOK_ALREADY_EXISTS",
        message: string,
    ) {
        super(message)
        this.name = "LibraryError"
    }
}

/**
 * Source de vérité du domaine, injectée dans le resolver. Le même service
 * pourrait alimenter des contrôleurs REST sans changer le schéma GraphQL.
 */
@Injectable(LifetimeEnum.SINGLETON)
export class LibraryService {
    private readonly books = new Map<string, Book>()
    private readonly authors = new Map<string, Author>()

    constructor() {
        this.reset()
    }

    list(search?: string, limit = 10): Book[] {
        const needle = (search ?? "").trim().toLowerCase()
        return [...this.books.values()]
            .filter((book) => needle.length === 0 || book.title.toLowerCase().includes(needle))
            .sort((left, right) => left.title.localeCompare(right.title))
            .slice(0, Math.max(1, limit))
    }

    getBook(id: string): Book | undefined {
        return this.books.get(id)
    }

    getAuthor(id: string): Author | undefined {
        return this.authors.get(id)
    }

    /** Unknown-author guard shared by `create` and `update`. */
    hasAuthor(id: string): boolean {
        return this.authors.has(id)
    }

    /**
     * Case-insensitive title lookup, used to keep titles unique across the
     * catalog. `except` skips a book so an update can keep its own title.
     */
    findByTitle(title: string, except?: string): Book | undefined {
        const needle = title.trim().toLowerCase()
        return [...this.books.values()]
            .find((book) => book.id !== except && book.title.trim().toLowerCase() === needle)
    }

    /**
     * Filter by author. An unknown author is not an error: the relation simply
     * has no books, so the GraphQL field resolves to an empty list.
     */
    listByAuthor(authorId: string, limit = 10): Book[] {
        return [...this.books.values()]
            .filter((book) => book.authorId === authorId)
            .sort((left, right) => left.title.localeCompare(right.title))
            .slice(0, Math.max(1, limit))
    }

    /**
     * Apply a partial update. Referential integrity is checked here rather
     * than in the resolver so REST callers get the same guarantee. Renaming a
     * book to a title already used by another one is refused as well.
     */
    update(book: Book, input: UpdateBook): Book {
        if (input.authorId && !this.authors.has(input.authorId)) {
            throw new LibraryError("AUTHOR_NOT_FOUND", `Auteur introuvable : ${input.authorId}`)
        }

        if (input.title && this.findByTitle(input.title, book.id)) {
            throw new LibraryError("BOOK_ALREADY_EXISTS", `Livre déjà existant : ${input.title}`)
        }

        const updated: Book = {...book, ...input}
        this.books.set(updated.id, updated)
        return updated
    }

    remove(id: string): Book | undefined {
        const book = this.books.get(id)
        if (!book) return undefined
        this.books.delete(id)
        return book
    }

    create(input: CreateBook): Book {
        if (!this.authors.has(input.authorId)) {
            throw new LibraryError("AUTHOR_NOT_FOUND", `Auteur introuvable : ${input.authorId}`)
        }

        if (this.findByTitle(input.title)) {
            throw new LibraryError("BOOK_ALREADY_EXISTS", `Livre déjà existant : ${input.title}`)
        }

        const book: Book = {id: crypto.randomUUID(), ...input}
        this.books.set(book.id, book)
        return book
    }

    reset(): void {
        this.books.clear()
        this.authors.clear()

        this.authors.set(AUTHOR_ADA, {id: AUTHOR_ADA, name: "Ada Lovelace", country: "UK"})
        this.authors.set(AUTHOR_GRACE, {id: AUTHOR_GRACE, name: "Grace Hopper", country: "US"})

        this.books.set(BOOK_DUNE, {id: BOOK_DUNE, title: "Dune", year: 1965, authorId: AUTHOR_ADA})
        this.books.set(BOOK_FOUNDATION, {
            id: BOOK_FOUNDATION,
            title: "Foundation",
            year: 1951,
            authorId: AUTHOR_GRACE,
        })
    }
}

import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"
import type {Author, Book, CreateBook} from "./library.contract.ts"

export const AUTHOR_ADA = "11111111-1111-4111-8111-111111111111"
export const AUTHOR_GRACE = "22222222-2222-4222-8222-222222222222"

export const BOOK_DUNE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
export const BOOK_FOUNDATION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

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

    create(input: CreateBook): Book {
        if (!this.authors.has(input.authorId)) {
            throw new Error(`Auteur introuvable : ${input.authorId}`)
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

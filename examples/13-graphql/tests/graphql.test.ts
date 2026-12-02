import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, RaitonConfig} from "raiton/core"
import {createGraphQLHarness} from "raiton/graphql"
import {
    AUTHOR_ADA,
    BOOK_DUNE,
    LibraryService,
} from "../source/library/library.service.ts"
import "../source/library/library.resolver.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }

    text(text: string) {
        this.body = text
        return this
    }

    json(json: any) {
        this.body = json
        return this
    }

    type() {
        return this
    }
}

function library(): LibraryService {
    return Application.container.get<LibraryService>("LibraryService")!
}

async function request(
    app: Application,
    method: string,
    url: string,
    body?: unknown,
) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

beforeEach(() => {
    library().reset()
})

afterEach(() => {
    RaitonConfig.reset()
})

describe("13 — GraphQL", () => {
    it("exécute une query avec variables, alias et sélection", async () => {
        const harness = createGraphQLHarness()

        const result = await harness.execute(`
          query Search($search: String) {
            found: books(search: $search) { id title year authorId }
            all: books { id }
          }
        `, {search: "dune"})

        expect(result.errors).toBeUndefined()
        expect((result.data as any).found).toHaveLength(1)
        expect((result.data as any).found[0].title).toBe("Dune")
        expect((result.data as any).all).toHaveLength(2)
    })

    it("applique la limite et retourne un livre par id", async () => {
        const harness = createGraphQLHarness()

        const limited = await harness.execute(`{ books(limit: 1) { id title } }`)
        expect((limited.data as any).books).toHaveLength(1)

        const result = await harness.execute(`
          query Book($id: ID!) {
            book(id: $id) { id title year }
            author(id: "${AUTHOR_ADA}") { name country }
          }
        `, {id: BOOK_DUNE})

        expect(result.errors).toBeUndefined()
        expect((result.data as any).book.title).toBe("Dune")
        expect((result.data as any).author.name).toBe("Ada Lovelace")
    })

    it("exécute une mutation et valide l'entrée avant le resolver", async () => {
        const harness = createGraphQLHarness()

        const created = await harness.execute(`
          mutation Create($input: CreateBookInput!) {
            createBook(input: $input) { id title year authorId }
          }
        `, {
            input: {
                title: "The Art of Computer Programming",
                year: 1968,
                authorId: AUTHOR_ADA,
            },
        })

        expect(created.errors).toBeUndefined()
        expect((created.data as any).createBook.id).toBeString()
        expect(library().list()).toHaveLength(3)

        const invalid = await harness.execute(`
          mutation {
            createBook(input: {title: "x", year: -1, authorId: "${AUTHOR_ADA}"}) { id }
          }
        `)

        expect(invalid.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
        expect(library().list()).toHaveLength(3)
    })

    it("génère un SDL stable avec types et opérations", () => {
        const harness = createGraphQLHarness()
        const sdl = harness.sdl()

        expect(sdl).toContain("type Book")
        expect(sdl).toContain("type Author")
        expect(sdl).toContain("input CreateBookInput")
        expect(sdl).toContain("type Query")
        expect(sdl).toContain("type Mutation")
        expect(sdl).toContain("books(")
        expect(sdl).toContain("createBook(input: CreateBookInput!): Book!")
    })

    it("monte l'endpoint HTTP et refuse une mutation en GET", async () => {
        RaitonConfig.reset()
        RaitonConfig.current.set("graphql", {
            enabled: true,
            path: "/graphql",
            introspection: true,
            graphiql: false,
        } as any)

        const app = new Application({prefix: "/api"})

        const reply = await request(app, "POST", "/api/graphql", {
            query: `{ books(search: "foundation") { id title } }`,
        })

        expect(reply.statusCode).toBe(200)
        expect(reply.body.data.books[0].title).toBe("Foundation")

        const mutation = `mutation { createBook(input: {title: "X", year: 2020, authorId: "${AUTHOR_ADA}"}) { id } }`
        const refused = await request(
            app,
            "GET",
            `/api/graphql?query=${encodeURIComponent(mutation)}`,
        )

        expect(refused.statusCode).toBe(405)
        expect(refused.body.errors[0].extensions.code).toBe("GRAPHQL_MUTATION_VIA_GET")
    })
})

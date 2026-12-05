import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, RaitonConfig} from "raiton/core"
import {createGraphQLHarness} from "raiton/graphql"
import {
    AUTHOR_ADA,
    AUTHOR_GRACE,
    BOOK_DUNE,
    BOOK_FOUNDATION,
    LibraryService,
} from "../source/library/library.service.ts"
import "../source/library/library.resolver.ts"

const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999"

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

/**
 * Builds a fresh `Application` with the GraphQL plugin mounted at
 * `/api/graphql`. The config is set before construction because the plugin
 * reads it at registration time.
 */
function httpApp(options: {introspection?: boolean; graphiql?: boolean} = {}) {
    RaitonConfig.reset()
    RaitonConfig.current.set("graphql", {
        enabled: true,
        path: "/graphql",
        introspection: options.introspection ?? true,
        graphiql: options.graphiql ?? false,
    } as any)
    return new Application({prefix: "/api"})
}

beforeEach(() => {
    library().reset()
})

afterEach(() => {
    RaitonConfig.reset()
})

describe("13 — GraphQL", () => {
    describe("queries", () => {
        it("exécute une query avec variables, alias et sélection", async () => {
            const harness = createGraphQLHarness()

            const result = await harness.execute(`
              query Search($search: String) {
                found: books(search: $search) { id title year authorId }
                all: books { id }
              }
            `, {search: "dune"})

            expect(result.errors).toBeUndefined()
            expect((result.data as any).found).toEqual([{
                id: BOOK_DUNE,
                title: "Dune",
                year: 1965,
                authorId: AUTHOR_ADA,
            }])
            expect((result.data as any).all).toEqual([{id: BOOK_DUNE}, {id: BOOK_FOUNDATION}])
            expect(Object.keys(result.data as any)).toEqual(["found", "all"])
        })

        it("trie par titre, ignore la casse et applique la limite", async () => {
            const harness = createGraphQLHarness()

            const trimmed = await harness.execute(`{ books(search: "  DUNE  ") { title } }`)
            expect((trimmed.data as any).books).toEqual([{title: "Dune"}])

            const limited = await harness.execute(`{ books(limit: 1) { title } }`)
            expect((limited.data as any).books).toHaveLength(1)
            expect((limited.data as any).books[0].title).toBe("Dune")
        })

        it("retourne null pour un livre ou un auteur inconnu", async () => {
            const harness = createGraphQLHarness()

            const result = await harness.execute(`
              query {
                book(id: "${UNKNOWN_ID}") { id }
                author(id: "${UNKNOWN_ID}") { id }
                known: book(id: "${BOOK_DUNE}") { title year }
              }
            `)

            expect(result.errors).toBeUndefined()
            expect(result.data).toEqual({
                book: null,
                author: null,
                known: {title: "Dune", year: 1965},
            })
        })

        it("résout les fragments et les directives @skip et @include", async () => {
            const harness = createGraphQLHarness()

            const result = await harness.execute(`
              query Library($skip: Boolean!, $withYear: Boolean!) {
                root: __typename
                books(limit: 2) {
                  ...BookFields
                  title @skip(if: $skip)
                  year @include(if: $withYear)
                }
              }
              fragment BookFields on Book { id authorId }
            `, {skip: true, withYear: false})

            expect(result.errors).toBeUndefined()
            expect((result.data as any).root).toBe("Query")
            expect((result.data as any).books).toEqual([
                {id: BOOK_DUNE, authorId: AUTHOR_ADA},
                {id: BOOK_FOUNDATION, authorId: AUTHOR_GRACE},
            ])
        })

        it("filtre les livres par auteur et retourne une liste vide pour un auteur inconnu", async () => {
            const harness = createGraphQLHarness()

            const filtered = await harness.execute(`
              query ByAuthor($authorId: ID!) {
                booksByAuthor(authorId: $authorId) { title authorId }
              }
            `, {authorId: AUTHOR_GRACE})

            expect(filtered.errors).toBeUndefined()
            expect((filtered.data as any).booksByAuthor).toEqual([
                {title: "Foundation", authorId: AUTHOR_GRACE},
            ])

            const unknown = await harness.execute(`
              query { booksByAuthor(authorId: "${UNKNOWN_ID}") { id } }
            `)

            expect(unknown.errors).toBeUndefined()
            expect((unknown.data as any).booksByAuthor).toEqual([])
        })
    })

    describe("documents et opérations", () => {
        it("exige operationName pour un document multi-opérations", async () => {
            const harness = createGraphQLHarness()

            const ambiguous = await harness.execute(`
              query A { books(limit: 1) { title } }
              query B { books(limit: 2) { id } }
            `)

            expect(ambiguous.data).toBeNull()
            expect(ambiguous.errors?.[0].extensions.code).toBe("GRAPHQL_VALIDATION_ERROR")
            expect(ambiguous.errors?.[0].extensions.statusCode).toBe(400)
            expect(ambiguous.errors?.[0].message).toContain("operationName is required")

            const selected = await harness.execute(`
              query A { books(limit: 1) { title } }
              query B { books(limit: 2) { id } }
            `, {}, "B")

            expect(selected.errors).toBeUndefined()
            expect((selected.data as any).books).toHaveLength(2)
        })

        it("signale une opération nommée inexistante", async () => {
            const harness = createGraphQLHarness()

            const result = await harness.execute(`query A { books { id } }`, {}, "Missing")

            expect(result.data).toBeNull()
            expect(result.errors?.[0].extensions.code).toBe("GRAPHQL_OPERATION_NOT_FOUND")
            expect(result.errors?.[0].message).toBe('Operation "Missing" was not found')
        })
    })

    describe("validation des arguments", () => {
        it("borne la limite entre 1 et 50", async () => {
            const harness = createGraphQLHarness()

            const zero = await harness.execute(`{ books(limit: 0) { id } }`)
            expect(zero.data).toEqual({books: null})
            expect(zero.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
            expect(zero.errors?.[0].path).toEqual(["books", "limit"])
            expect(zero.errors?.[0].extensions.details[0]).toMatchObject({
                code: "invalid_number",
                expected: "integer (>= 1, <= 50)",
                received: "0",
            })

            const tooMany = await harness.execute(`{ books(limit: 51) { id } }`)
            expect(tooMany.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
            expect(tooMany.errors?.[0].extensions.details[0].message)
                .toBe("Expected integer to be less or equal to 50")
        })

        it("rejette un identifiant malformé et un argument requis manquant", async () => {
            const harness = createGraphQLHarness()

            const malformed = await harness.execute(`query { booksByAuthor(authorId: "not-a-uuid") { id } }`)
            expect(malformed.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
            expect(malformed.errors?.[0].path).toEqual(["booksByAuthor", "authorId"])

            const missing = await harness.execute(`{ book { id } }`)
            expect(missing.data).toEqual({book: null})
            expect(missing.errors?.[0].message).toBe('Argument "id" is required')
            expect(missing.errors?.[0].path).toEqual(["book", "id"])
            expect(missing.errors?.[0].extensions.details).toEqual({field: "id"})
        })
    })

    describe("mutations", () => {
        it("crée un livre valide", async () => {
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
            expect((created.data as any).createBook.title).toBe("The Art of Computer Programming")
            expect(library().list()).toHaveLength(3)
        })

        it("refuse un auteur inconnu et un titre déjà utilisé", async () => {
            const harness = createGraphQLHarness()

            const badAuthor = await harness.execute(`
              mutation { createBook(input: {title: "Neuromancer", year: 1984, authorId: "${UNKNOWN_ID}"}) { id } }
            `)

            expect(badAuthor.data).toEqual({createBook: null})
            expect(badAuthor.errors?.[0].extensions.code).toBe("AUTHOR_NOT_FOUND")
            expect(badAuthor.errors?.[0].extensions.statusCode).toBe(404)
            expect(badAuthor.errors?.[0].path).toEqual(["createBook"])
            expect(library().list()).toHaveLength(2)

            // Titles are unique regardless of casing and surrounding spaces.
            const duplicate = await harness.execute(`
              mutation { createBook(input: {title: "  dune ", year: 2000, authorId: "${AUTHOR_ADA}"}) { id } }
            `)

            expect(duplicate.data).toEqual({createBook: null})
            expect(duplicate.errors?.[0].extensions.code).toBe("BOOK_ALREADY_EXISTS")
            expect(duplicate.errors?.[0].extensions.statusCode).toBe(409)
            expect(duplicate.errors?.[0].message).toBe("Livre déjà existant :   dune ")
            expect(library().list()).toHaveLength(2)
        })

        it("rejette une entrée invalide avant le resolver", async () => {
            const harness = createGraphQLHarness()

            const invalid = await harness.execute(`
              mutation {
                createBook(input: {title: "x", year: -1, authorId: "${AUTHOR_ADA}"}) { id }
              }
            `)

            expect(invalid.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
            // The issue path is relative to the `input` argument schema.
            expect(invalid.errors?.[0].extensions.details[0].path).toBe("year")
            expect(library().list()).toHaveLength(2)
        })

        it("met à jour partiellement un livre, y compris avec un patch vide", async () => {
            const harness = createGraphQLHarness()

            const updated = await harness.execute(`
              mutation Update($id: ID!, $input: UpdateBookInput!) {
                updateBook(id: $id, input: $input) { id title year authorId }
              }
            `, {id: BOOK_DUNE, input: {title: "Dune Messiah", year: 1969}})

            expect(updated.errors).toBeUndefined()
            expect((updated.data as any).updateBook).toEqual({
                id: BOOK_DUNE,
                title: "Dune Messiah",
                year: 1969,
                authorId: AUTHOR_ADA,
            })
            expect(library().getBook(BOOK_DUNE)?.title).toBe("Dune Messiah")

            // An empty patch is valid and keeps every field untouched.
            const untouched = await harness.execute(`
              mutation { updateBook(id: "${BOOK_DUNE}", input: {}) { title year authorId } }
            `)

            expect(untouched.errors).toBeUndefined()
            expect((untouched.data as any).updateBook).toEqual({
                title: "Dune Messiah",
                year: 1969,
                authorId: AUTHOR_ADA,
            })
        })

        it("expose des codes stables pour une mise à jour invalide", async () => {
            const harness = createGraphQLHarness()

            const missing = await harness.execute(`
              mutation { updateBook(id: "${UNKNOWN_ID}", input: {year: 2000}) { id } }
            `)
            expect(missing.errors?.[0].extensions.code).toBe("BOOK_NOT_FOUND")
            expect(missing.errors?.[0].extensions.statusCode).toBe(404)

            const badAuthor = await harness.execute(`
              mutation { updateBook(id: "${BOOK_DUNE}", input: {authorId: "${UNKNOWN_ID}"}) { id } }
            `)
            expect(badAuthor.errors?.[0].extensions.code).toBe("AUTHOR_NOT_FOUND")

            const duplicate = await harness.execute(`
              mutation { updateBook(id: "${BOOK_FOUNDATION}", input: {title: "dune"}) { id } }
            `)
            expect(duplicate.errors?.[0].extensions.code).toBe("BOOK_ALREADY_EXISTS")

            // Keeping its own title is not a conflict.
            const self = await harness.execute(`
              mutation { updateBook(id: "${BOOK_DUNE}", input: {title: "Dune", year: 1966}) { year } }
            `)
            expect(self.errors).toBeUndefined()
            expect((self.data as any).updateBook.year).toBe(1966)

            const invalid = await harness.execute(`
              mutation { updateBook(id: "${BOOK_DUNE}", input: {title: ""}) { id } }
            `)
            expect(invalid.errors?.[0].extensions.code).toBe("VALIDATION_ERROR")
        })

        it("supprime un livre une seule fois", async () => {
            const harness = createGraphQLHarness()

            const deleted = await harness.execute(`
              mutation { deleteBook(id: "${BOOK_DUNE}") { id title } }
            `)

            expect(deleted.errors).toBeUndefined()
            expect((deleted.data as any).deleteBook.title).toBe("Dune")
            expect(library().list()).toHaveLength(1)

            const again = await harness.execute(`
              mutation { deleteBook(id: "${BOOK_DUNE}") { id } }
            `)
            expect(again.errors?.[0].extensions.code).toBe("BOOK_NOT_FOUND")
        })

        it("poursuit un document quand un champ échoue", async () => {
            const harness = createGraphQLHarness()

            const result = await harness.execute(`
              mutation {
                failing: updateBook(id: "${UNKNOWN_ID}", input: {year: 2000}) { id }
                removed: deleteBook(id: "${BOOK_FOUNDATION}") { id }
              }
            `)

            expect(result.data).toEqual({
                failing: null,
                removed: {id: BOOK_FOUNDATION},
            })
            expect(result.errors).toHaveLength(1)
            expect(result.errors?.[0].path).toEqual(["failing"])
            expect(result.errors?.[0].extensions.code).toBe("BOOK_NOT_FOUND")
            expect(library().getBook(BOOK_FOUNDATION)).toBeUndefined()
        })
    })

    describe("schéma et introspection", () => {
        it("génère un SDL stable avec types et signatures exactes", () => {
            const harness = createGraphQLHarness()
            const sdl = harness.sdl()

            expect(sdl).toContain("type Book {\n  id: ID!\n  title: String!\n  year: Int!\n  authorId: ID!\n}")
            expect(sdl).toContain("input CreateBookInput {\n  title: String!\n  year: Int!\n  authorId: ID!\n}")
            expect(sdl).toContain("books(limit: Int = 10, search: String): [Book]!")
            expect(sdl).toContain("booksByAuthor(limit: Int = 10, authorId: ID!): [Book]!")
            expect(sdl).toContain("createBook(input: CreateBookInput!): Book!")
            expect(sdl).toContain("updateBook(input: UpdateBookInput!, id: ID!): Book!")
            expect(sdl).toContain("deleteBook(id: ID!): Book!")
        })

        it("expose le schéma via __schema et __type", async () => {
            const harness = createGraphQLHarness()

            const schema = await harness.execute(`{
              __schema {
                queryType { name }
                mutationType { name }
                types { name }
              }
            }`)

            expect(schema.errors).toBeUndefined()
            expect((schema.data as any).__schema.queryType.name).toBe("Query")
            expect((schema.data as any).__schema.mutationType.name).toBe("Mutation")
            expect((schema.data as any).__schema.types.map((type: any) => type.name))
                .toEqual(expect.arrayContaining(["Book", "Author", "CreateBookInput", "UpdateBookInput"]))

            const type = await harness.execute(`{ __type(name: "Book") { name } }`)
            expect((type.data as any).__type.name).toBe("Book")
        })
    })

    describe("endpoint HTTP", () => {
        it("sert une query en POST et refuse une mutation en GET", async () => {
            const app = httpApp()

            const reply = await request(app, "POST", "/api/graphql", {
                query: `{ books(search: "foundation") { id title } }`,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.data.books).toEqual([{id: BOOK_FOUNDATION, title: "Foundation"}])

            const mutation = `mutation { createBook(input: {title: "X", year: 2020, authorId: "${AUTHOR_ADA}"}) { id } }`
            const refused = await request(
                app,
                "GET",
                `/api/graphql?query=${encodeURIComponent(mutation)}`,
            )

            expect(refused.statusCode).toBe(405)
            expect(refused.body.errors[0].extensions.code).toBe("GRAPHQL_MUTATION_VIA_GET")
        })

        it("sert une query en GET avec variables encodées", async () => {
            const app = httpApp()
            const query = `query ByAuthor($authorId: ID!) { booksByAuthor(authorId: $authorId) { title } }`
            const url = `/api/graphql?query=${encodeURIComponent(query)}&variables=${encodeURIComponent(JSON.stringify({authorId: AUTHOR_GRACE}))}`

            const reply = await request(app, "GET", url)

            expect(reply.statusCode).toBe(200)
            expect(reply.body.data.booksByAuthor).toEqual([{title: "Foundation"}])

            const invalidVariables = await request(
                app,
                "GET",
                `/api/graphql?query=${encodeURIComponent("{ books { id } }")}&variables=not-json`,
            )

            expect(invalidVariables.statusCode).toBe(400)
            expect(invalidVariables.body.errors[0].message).toBe("Invalid variables JSON")
            expect(invalidVariables.body.errors[0].extensions.code).toBe("GRAPHQL_VALIDATION_ERROR")
        })

        it("refuse un POST sans corps ni query", async () => {
            const app = httpApp()

            const empty = await request(app, "POST", "/api/graphql")
            expect(empty.statusCode).toBe(400)
            expect(empty.body.errors[0].message).toBe("A GraphQL request body is required")

            const malformed = await request(app, "POST", "/api/graphql", "not-an-object")
            expect(malformed.statusCode).toBe(400)
            expect(malformed.body.errors[0].message).toBe("A GraphQL query is required")
        })

        it("sert GraphiQL sur un GET sans query", async () => {
            const app = httpApp({graphiql: true})

            const reply = await request(app, "GET", "/api/graphql")

            expect(reply.statusCode).toBe(200)
            expect(String(reply.body)).toStartWith("<!DOCTYPE html>")
            expect(String(reply.body)).toContain("GraphiQL")
        })

        it("désactive l'introspection tout en répondant 200", async () => {
            const app = httpApp({introspection: false})

            const reply = await request(app, "POST", "/api/graphql", {
                query: `{ __schema { queryType { name } } }`,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.data.__schema).toBeNull()
            expect(reply.body.errors[0].extensions.code).toBe("GRAPHQL_INTROSPECTION_DISABLED")
        })

        it("garde le statut HTTP 200 pour une erreur de domaine", async () => {
            const app = httpApp()

            const reply = await request(app, "POST", "/api/graphql", {
                query: `mutation { deleteBook(id: "${UNKNOWN_ID}") { id } }`,
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.data).toEqual({deleteBook: null})
            expect(reply.body.errors[0].extensions.code).toBe("BOOK_NOT_FOUND")
            expect(reply.body.errors[0].extensions.statusCode).toBe(404)
        })
    })
})

import {
    Body,
    Controllable,
    Delete,
    Get,
    HttpException,
    HttpStatus,
    Param,
    Patch,
    Post,
    Put,
    Query,
} from "raiton/framework"

interface CatalogItem {
    id: string
    title: string
    category: string
    inStock: boolean
}

interface CreateItemBody {
    title?: string
    category?: string
}

interface ReplaceItemBody {
    title?: string
    category?: string
    inStock?: boolean
}

type UpdateItemBody = Partial<Pick<CatalogItem, "title" | "category" | "inStock">>

const seed: CatalogItem[] = [
    {id: "1", title: "Clavier mécanique", category: "périphériques", inStock: true},
    {id: "2", title: "Souris ergonomique", category: "périphériques", inStock: true},
    {id: "3", title: "Écran 27 pouces", category: "affichage", inStock: false},
    {id: "4", title: "Casque audio", category: "audio", inStock: true},
    {id: "5", title: "Webcam 4K", category: "vidéo", inStock: true},
]

@Controllable("/catalog")
export class CatalogController {
    // One controller instance is compiled per application, so this state is
    // shared by every request handled by that application. Rows are cloned
    // instead of referenced: two applications built from the same module must
    // not mutate each other through the seed constants.
    private items = seed.map((item) => ({...item}))
    private nextId = seed.length + 1

    /**
     * `GET /api/catalog?page=1&limit=10&category=audio&inStock=false`
     *
     * Both pagination values arrive as strings. Parsing is defensive: a missing
     * or non-numeric value falls back to the default instead of reaching NaN.
     *
     * Filters are applied before pagination, so `total` counts the matching
     * rows — not the whole catalogue. `category` is an exact, case-insensitive
     * match while `inStock` only accepts the literal `true` or `false`.
     */
    @Get("/")
    list(
        @Query("page") page?: string,
        @Query("limit") limit?: string,
        @Query("category") category?: string,
        @Query("inStock") inStock?: string,
    ) {
        const available = this.readStock(inStock)
        const wantedCategory = category?.trim().toLowerCase()
        const matching = this.items.filter((item) => {
            const matchesCategory = !wantedCategory || item.category.toLowerCase() === wantedCategory
            const matchesStock = available === undefined || item.inStock === available
            return matchesCategory && matchesStock
        })

        const currentPage = Math.max(1, Number.parseInt(page ?? "1", 10) || 1)
        const pageSize = Math.min(50, Math.max(1, Number.parseInt(limit ?? "10", 10) || 10))
        const start = (currentPage - 1) * pageSize

        return {
            page: currentPage,
            limit: pageSize,
            total: matching.length,
            items: matching.slice(start, start + pageSize),
        }
    }

    /**
     * `GET /api/catalog/:id`
     *
     * `@Param` always yields strings: no numeric conversion is attempted, so
     * IDs keep leading zeros and any URL-safe character.
     */
    @Get("/:id")
    getOne(@Param("id") id: string): CatalogItem {
        return this.find(id)
    }

    /**
     * `GET /api/catalog/search?q=...&inStock=true|false`
     *
     * Declared after `/:id` on purpose: the router indexes static segments
     * separately and always prefers them, so `/catalog/search` never reaches
     * `getOne` and matches `id = "search"`.
     */
    @Get("/search")
    search(
        @Query("q") q?: string,
        @Query("inStock") inStock?: string,
    ) {
        const query = q?.trim()
        if (!query) {
            throw new HttpException(
                "Le paramètre q est obligatoire",
                HttpStatus.BAD_REQUEST,
                "SEARCH_QUERY_REQUIRED",
            )
        }

        const available = this.readStock(inStock)
        const needle = query.toLowerCase()
        const items = this.items.filter((item) => {
            const matchesText = item.title.toLowerCase().includes(needle)
                || item.category.toLowerCase().includes(needle)
            const matchesStock = available === undefined || item.inStock === available
            return matchesText && matchesStock
        })

        return {
            query,
            inStock: available ?? null,
            total: items.length,
            items,
        }
    }

    /**
     * `GET /api/catalog/stats`
     *
     * Another static route that cohabits with `/:id`. Aggregating here keeps
     * `list` focused on pagination and shows that route handlers may return
     * any JSON-serialisable shape.
     */
    @Get("/stats")
    stats() {
        const byCategory: Record<string, number> = {}
        for (const item of this.items) {
            byCategory[item.category] = (byCategory[item.category] ?? 0) + 1
        }

        return {
            total: this.items.length,
            inStock: this.items.filter((item) => item.inStock).length,
            outOfStock: this.items.filter((item) => !item.inStock).length,
            byCategory,
        }
    }

    /**
     * `POST /api/catalog`
     *
     * Returns an object carrying `statusCode`; the application reads it and
     * applies the real HTTP status (`201`) without a wrapper class.
     */
    @Post("/")
    create(@Body() body: CreateItemBody) {
        const title = body?.title?.trim()

        if (!title) {
            throw new HttpException(
                "Le titre est obligatoire",
                HttpStatus.BAD_REQUEST,
                "TITLE_REQUIRED",
            )
        }

        const item: CatalogItem = {
            id: String(this.nextId++),
            title,
            category: body.category?.trim() || "divers",
            inStock: true,
        }

        this.items.push(item)
        return {statusCode: HttpStatus.CREATED, data: item}
    }

    /**
     * `PUT /api/catalog/:id`
     *
     * Full replacement is stricter than `PATCH`: every mutable field is
     * required. Rejecting partial payloads makes the two verbs semantically
     * different instead of aliases.
     */
    @Put("/:id")
    replace(@Param("id") id: string, @Body() body: ReplaceItemBody): CatalogItem {
        const item = this.find(id)
        const title = body?.title?.trim()
        const category = body?.category?.trim()

        if (!title || !category || typeof body?.inStock !== "boolean") {
            throw new HttpException(
                "title, category et inStock sont obligatoires",
                HttpStatus.BAD_REQUEST,
                "INVALID_REPLACEMENT",
            )
        }

        item.title = title
        item.category = category
        item.inStock = body.inStock
        return item
    }

    /**
     * `PATCH /api/catalog/:id`
     *
     * Only the keys present in the body are written, which preserves the
     * other fields. An explicit `false`/`""` is still applied because the
     * check is `!== undefined`, not truthiness.
     */
    @Patch("/:id")
    update(@Param("id") id: string, @Body() body: UpdateItemBody): CatalogItem {
        const item = this.find(id)

        if (body.title !== undefined) item.title = body.title
        if (body.category !== undefined) item.category = body.category
        if (body.inStock !== undefined) item.inStock = body.inStock

        return item
    }

    /**
     * `POST /api/catalog/:id/restock`
     *
     * Action sub-route rather than a field update: restocking an item that is
     * already available is a business conflict (`409`), not a silent no-op.
     * The nested path keeps `PATCH /:id` free of conditional semantics.
     */
    @Post("/:id/restock")
    restock(@Param("id") id: string): CatalogItem {
        const item = this.find(id)

        if (item.inStock) {
            throw new HttpException(
                `Article déjà en stock : ${id}`,
                HttpStatus.CONFLICT,
                "ALREADY_IN_STOCK",
            )
        }

        item.inStock = true
        return item
    }

    /**
     * `DELETE /api/catalog/:id`
     *
     * `204` must not carry a payload; only the status code is meaningful.
     * Deleting twice therefore yields `404` on the second call.
     */
    @Delete("/:id")
    remove(@Param("id") id: string) {
        const index = this.items.findIndex((item) => item.id === id)

        if (index < 0) throw this.notFound(id)

        this.items.splice(index, 1)
        return {statusCode: HttpStatus.NO_CONTENT}
    }

    private readStock(inStock?: string): boolean | undefined {
        if (inStock === undefined) return undefined

        if (inStock !== "true" && inStock !== "false") {
            throw new HttpException(
                "inStock doit valoir true ou false",
                HttpStatus.BAD_REQUEST,
                "INVALID_IN_STOCK_FILTER",
            )
        }

        return inStock === "true"
    }

    private find(id: string): CatalogItem {
        const item = this.items.find((candidate) => candidate.id === id)
        if (!item) throw this.notFound(id)
        return item
    }

    private notFound(id: string): HttpException {
        return new HttpException(
            `Article introuvable : ${id}`,
            HttpStatus.NOT_FOUND,
            "ARTICLE_NOT_FOUND",
        )
    }
}

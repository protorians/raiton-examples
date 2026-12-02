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
    private items = [...seed]
    private nextId = seed.length + 1

    @Get("/")
    list(
        @Query("page") page?: string,
        @Query("limit") limit?: string,
    ) {
        const currentPage = Math.max(1, Number.parseInt(page ?? "1", 10) || 1)
        const pageSize = Math.min(50, Math.max(1, Number.parseInt(limit ?? "10", 10) || 10))
        const start = (currentPage - 1) * pageSize

        return {
            page: currentPage,
            limit: pageSize,
            total: this.items.length,
            items: this.items.slice(start, start + pageSize),
        }
    }

    @Get("/:id")
    getOne(@Param("id") id: string): CatalogItem {
        return this.find(id)
    }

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

        // Un objet retourné qui porte `statusCode` pilote le statut HTTP.
        return {statusCode: HttpStatus.CREATED, data: item}
    }

    @Patch("/:id")
    update(@Param("id") id: string, @Body() body: UpdateItemBody): CatalogItem {
        const item = this.find(id)

        if (body.title !== undefined) item.title = body.title
        if (body.category !== undefined) item.category = body.category
        if (body.inStock !== undefined) item.inStock = body.inStock

        return item
    }

    @Delete("/:id")
    remove(@Param("id") id: string) {
        const index = this.items.findIndex((item) => item.id === id)

        if (index < 0) throw this.notFound(id)

        this.items.splice(index, 1)
        return {statusCode: HttpStatus.NO_CONTENT}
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

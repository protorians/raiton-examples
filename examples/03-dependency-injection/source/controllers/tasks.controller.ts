import {
    Body,
    Controllable,
    Delete,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Param,
    Patch,
    Post,
    Query,
} from "raiton/framework"
import type {CreateTaskInput, TaskFilter, UpdateTaskInput} from "../tasks/task.types.ts"
import {TaskAlreadyDoneError, TaskNotFoundError, TasksService} from "../tasks/tasks.service.ts"

@Controllable("/tasks")
export class TasksController {
    constructor(@Inject(TasksService) private readonly tasks: TasksService) {
    }

    /**
     * `GET /api/tasks?done=true&q=exemple`
     *
     * Query strings are always strings, so the controller — not the service —
     * is responsible for parsing and rejecting malformed booleans.
     */
    @Get("/")
    list(
        @Query("done") done?: string,
        @Query("q") q?: string,
    ) {
        const filter: TaskFilter = {}

        if (done !== undefined) {
            if (done !== "true" && done !== "false") {
                throw new HttpException(
                    "done doit valoir true ou false",
                    HttpStatus.BAD_REQUEST,
                    "INVALID_DONE_FILTER",
                )
            }
            filter.done = done === "true"
        }

        const query = q?.trim()
        if (query) filter.q = query

        return this.tasks.list(filter)
    }

    /**
     * `GET /api/tasks/stats`
     *
     * Declared next to `/:id` on purpose: static segments are matched before
     * parameters, so `stats` is never interpreted as a task ID.
     */
    @Get("/stats")
    stats() {
        return this.tasks.stats()
    }

    @Get("/:id")
    getOne(@Param("id") id: string) {
        return this.translate(() => this.tasks.get(id))
    }

    /**
     * `POST /api/tasks`
     *
     * The body is validated at the edge: `@Body()` returns the raw payload, so
     * a missing, blank or non-string `title` would otherwise reach the service
     * and produce a task without a usable title. The trimmed title is the only
     * value the service ever sees.
     */
    @Post("/")
    create(@Body() input: CreateTaskInput) {
        const title = this.readTitle(input)

        const task = this.translate(() => this.tasks.create({title}))
        return {statusCode: HttpStatus.CREATED, data: task}
    }

    /**
     * `POST /api/tasks/:id/complete`
     *
     * A business transition rather than a field update: completing an already
     * completed task returns `409` with a stable code.
     */
    @Post("/:id/complete")
    complete(@Param("id") id: string) {
        return this.translate(() => this.tasks.complete(id))
    }

    /**
     * `PATCH /api/tasks/:id`
     *
     * Partial update with an explicit contract: only `title` and `done` are
     * writable, `done` must be a real boolean, and an empty payload is a `400`
     * instead of a silent no-op that would still emit an audit entry.
     */
    @Patch("/:id")
    update(@Param("id") id: string, @Body() input: UpdateTaskInput) {
        const patch: UpdateTaskInput = {}

        if (input?.title !== undefined) patch.title = this.readTitle(input)

        if (input?.done !== undefined) {
            if (typeof input.done !== "boolean") {
                throw new HttpException(
                    "done doit être un booléen",
                    HttpStatus.BAD_REQUEST,
                    "INVALID_DONE_VALUE",
                )
            }
            patch.done = input.done
        }

        if (patch.title === undefined && patch.done === undefined) {
            throw new HttpException(
                "Aucun champ à mettre à jour",
                HttpStatus.BAD_REQUEST,
                "EMPTY_UPDATE",
            )
        }

        return this.translate(() => this.tasks.update(id, patch))
    }

    @Delete("/:id")
    remove(@Param("id") id: string) {
        this.translate(() => this.tasks.remove(id))
        return {statusCode: HttpStatus.NO_CONTENT}
    }

    /**
     * Shared title rule for `POST` and `PATCH`: a trimmed, non-empty string.
     * Keeping it in one place guarantees both verbs reject the same payloads
     * with the same code.
     */
    private readTitle(input?: {title?: unknown}): string {
        const title = typeof input?.title === "string" ? input.title.trim() : ""

        if (!title) {
            throw new HttpException(
                "Le titre est obligatoire",
                HttpStatus.BAD_REQUEST,
                "TITLE_REQUIRED",
            )
        }

        return title
    }

    /**
     * The service knows nothing about HTTP: it throws domain errors. The
     * controller translates them into `HttpException`, keeping the layers
     * decoupled.
     */
    private translate<T>(action: () => T): T {
        try {
            return action()
        } catch (error) {
            if (error instanceof TaskNotFoundError) {
                throw new HttpException(error.message, HttpStatus.NOT_FOUND, "TASK_NOT_FOUND")
            }
            if (error instanceof TaskAlreadyDoneError) {
                throw new HttpException(error.message, HttpStatus.CONFLICT, "TASK_ALREADY_DONE")
            }
            throw error
        }
    }
}

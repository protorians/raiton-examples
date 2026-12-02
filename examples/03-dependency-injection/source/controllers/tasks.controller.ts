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
} from "raiton/framework"
import type {CreateTaskInput, UpdateTaskInput} from "../tasks/task.types.ts"
import {TaskNotFoundError, TasksService} from "../tasks/tasks.service.ts"

@Controllable("/tasks")
export class TasksController {
    constructor(@Inject(TasksService) private readonly tasks: TasksService) {
    }

    @Get("/")
    list() {
        return this.tasks.list()
    }

    @Get("/:id")
    getOne(@Param("id") id: string) {
        return this.translate(() => this.tasks.get(id))
    }

    @Post("/")
    create(@Body() input: CreateTaskInput) {
        const task = this.translate(() => this.tasks.create(input))
        return {statusCode: HttpStatus.CREATED, data: task}
    }

    @Patch("/:id")
    update(@Param("id") id: string, @Body() input: UpdateTaskInput) {
        return this.translate(() => this.tasks.update(id, input))
    }

    @Delete("/:id")
    remove(@Param("id") id: string) {
        this.translate(() => this.tasks.remove(id))
        return {statusCode: HttpStatus.NO_CONTENT}
    }

    /**
     * Le service ignore le HTTP : il lève une erreur métier. Le contrôleur la
     * traduit en `HttpException`, ce qui garde les couches découplées.
     */
    private translate<T>(action: () => T): T {
        try {
            return action()
        } catch (error) {
            if (error instanceof TaskNotFoundError) {
                throw new HttpException(error.message, HttpStatus.NOT_FOUND, "TASK_NOT_FOUND")
            }
            throw error
        }
    }
}

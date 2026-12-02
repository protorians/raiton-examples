import {Controllable, Get, Param} from "raiton/framework"
import {Output, t, type Infer} from "raiton/contracts"

/**
 * Contrat de sortie : la même définition sert au typage TypeScript, à la
 * validation de développement et à la documentation OpenAPI.
 */
export const GreetingSchema = t.object({
    message: t.string(),
    name: t.string().optional(),
})

export type Greeting = Infer<typeof GreetingSchema>

@Controllable("/hello")
export class HelloController {
    @Get("/")
    @Output(GreetingSchema)
    index(): Greeting {
        return {message: "Hello from Raiton"}
    }

    @Get("/:name")
    @Output(GreetingSchema)
    greet(@Param("name") name: string): Greeting {
        return {message: `Hello, ${name} !`, name}
    }
}

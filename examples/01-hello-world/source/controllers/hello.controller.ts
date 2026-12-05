import {
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    Controllable,
    Get,
    Param,
} from "raiton/framework"
import {Output, t, type Infer} from "raiton/contracts"

/**
 * Output contract shared by every route of the controller.
 *
 * The same schemas drive three things at once:
 * - TypeScript inference through `Infer` (no duplicated interfaces);
 * - runtime response validation in development;
 * - the generated OpenAPI document.
 */
export const GreetingSchema = t.object({
    message: t.string({
        description: "Greeting rendered by the server",
        examples: ["Hello from Raiton"],
    }),
    name: t.string({
        description: "Name echoed back when the route contains a `:name` parameter",
        examples: ["Ada"],
    }).optional(),
})

export type Greeting = Infer<typeof GreetingSchema>

/**
 * Smallest useful Raiton controller.
 *
 * `@Controllable` declares the URL prefix; every `@Get` decorator registers a
 * route on the application when the controller is compiled. The `Api*`
 * decorators only enrich the OpenAPI document: they never change the routing.
 */
@ApiTags("hello")
@Controllable("/hello")
export class HelloController {
    /**
     * `GET /api/hello`
     *
     * No input, one stable output. Useful to check that the server boots and
     * that the output contract is wired correctly.
     */
    @Get("/")
    @ApiOperation({summary: "Default greeting"})
    @ApiOkResponse("Greeting rendered by the server", GreetingSchema)
    @Output(GreetingSchema)
    index(): Greeting {
        return {message: "Hello from Raiton"}
    }

    /**
     * `GET /api/hello/:name`
     *
     * `@Param("name")` extracts the path segment and passes it to the handler
     * as a string, exactly as matched by the router. Raiton does not decode the
     * segment, so `Ada%20Lovelace` arrives encoded and is echoed back verbatim.
     */
    @Get("/:name")
    @ApiOperation({summary: "Personalised greeting"})
    @ApiOkResponse("Greeting echoing the path segment", GreetingSchema)
    @Output(GreetingSchema)
    greet(@Param("name") name: string): Greeting {
        return {message: `Hello, ${name} !`, name}
    }
}

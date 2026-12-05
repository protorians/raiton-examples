import {
    Controllable,
    Get,
    Hookable,
    HttpException,
    HttpStatus,
    Inject,
    Param,
} from "raiton/framework"
import {HookAuditService} from "../audit/hook-audit.service.ts"

/**
 * Cible hookable : seules `greet` et `fail` sont exposées aux hooks.
 *
 * Le contrôleur ne connaît pas les hooks. Le wrapper est appliqué au moment de
 * la compilation de la route, sans modifier la signature de la méthode.
 * `silent` illustre l'exclusion : une déclaration `@Before("silent")` est
 * ignorée sans diagnostic et la route reste inchangée.
 */
@Controllable("/welcome")
@Hookable({
    include: ["greet", "fail"],
    exceptionPolicy: "propagate",
})
export class WelcomeController {
    constructor(@Inject(HookAuditService) private readonly audit: HookAuditService) {
    }

    @Get("/:name")
    greet(@Param("name") name: string) {
        this.audit.record("handler", name)
        return {message: `Bonjour ${name}`}
    }

    @Get("/error/boom")
    fail() {
        this.audit.record("handler:fail")
        throw new HttpException(
            "Échec simulé pour le hook OnError",
            HttpStatus.BAD_REQUEST,
            "DEMO_HOOK_FAILURE",
        )
    }

    @Get("/silent/:name")
    silent(@Param("name") name: string) {
        this.audit.record("handler:silent", name)
        return {message: `Silencieux ${name}`}
    }
}

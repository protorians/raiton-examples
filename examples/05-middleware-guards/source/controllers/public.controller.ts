import {Controllable, Get, Middleware, Req} from "raiton/framework"
import {demoAuth} from "../middleware/demo-auth.middleware.ts"

@Controllable("/public")
export class PublicController {
    @Get("/")
    open() {
        return {message: "Accessible sans authentification"}
    }

    /**
     * `GET /api/public/protected`
     *
     * Contrôleur public, route protégée : `@Middleware` posé sur la méthode ne
     * s'applique qu'à elle. Le middleware de classe (`@Middleware(demoAuth)` sur
     * `AdminController`) reste la façon la plus courte de protéger un
     * contrôleur entier.
     */
    @Get("/protected")
    @Middleware(demoAuth)
    protectedResource(@Req() request: any) {
        return {
            message: "Protégé par un middleware de route",
            user: request.user,
        }
    }
}

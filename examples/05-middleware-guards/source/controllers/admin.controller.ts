import {Controllable, createGuardDecoration, Get, Middleware, Req} from "raiton/framework"
import {adminOnly} from "../guards/admin.guard.ts"
import {demoAuth} from "../middleware/demo-auth.middleware.ts"

/**
 * `@Middleware` sur la classe protège toutes ses routes : la requête doit
 * porter `Authorization: Bearer ...`.
 */
@Controllable("/admin")
@Middleware(demoAuth)
export class AdminController {
    @Get("/profile")
    profile(@Req() request: any) {
        return {user: request.user}
    }

    @Get("/dashboard")
    @createGuardDecoration(adminOnly)
    dashboard(@Req() request: any) {
        return {
            message: "Bienvenue dans le tableau de bord",
            user: request.user,
        }
    }
}

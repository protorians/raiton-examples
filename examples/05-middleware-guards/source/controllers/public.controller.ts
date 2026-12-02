import {Controllable, Get} from "raiton/framework"

@Controllable("/public")
export class PublicController {
    @Get("/")
    open() {
        return {message: "Accessible sans authentification"}
    }
}

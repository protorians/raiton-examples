import {
    Body,
    Controllable,
    Get,
    Inject,
    Param,
    Post,
} from "raiton/framework"
import {KitService} from "../kits/kit.service.ts"

interface InstallInput {
    capabilities?: string[] | Record<string, boolean>
}

@Controllable("/kits")
export class KitsController {
    constructor(@Inject(KitService) private readonly kits: KitService) {
    }

    @Get("/")
    list() {
        return {kits: this.kits.list()}
    }

    @Get("/:name/scaffold")
    scaffold(@Param("name") name: string) {
        return this.kits.scaffold(name)
    }

    @Post("/:name/install")
    async install(@Param("name") name: string, @Body() input: InstallInput) {
        return {state: await this.kits.install(name, input?.capabilities)}
    }
}

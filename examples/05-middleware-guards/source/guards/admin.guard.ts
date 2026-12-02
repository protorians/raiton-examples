import {HttpException, HttpStatus} from "raiton/framework"
import type {GuardOptions} from "raiton/types"

/**
 * Guard nommé. Le handler renvoie `true` pour autoriser la requête.
 *
 * Pour un refus, on lève une `HttpException` plutôt que de renvoyer `false` :
 * la réponse 403 reste stable et le handler de route n'est pas exécuté.
 */
export const adminOnly: GuardOptions = {
    name: "admin-only",
    handler: async ({context}) => {
        if (context.state.user?.role === "admin") return true

        throw new HttpException(
            "Accès réservé aux administrateurs",
            HttpStatus.FORBIDDEN,
            "FORBIDDEN",
        )
    },
}

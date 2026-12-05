import {Encrypted} from "raiton/framework"

export interface AccountInput {
    id: string
    email: string
    secret: string
}

/**
 * Entité métier : le champ `secret` est chiffré au passage en persistance par
 * `encryptEntity()`, puis déchiffré par `decryptEntity()`.
 *
 * En mémoire, l'objet reste lisible : le vault ne s'applique qu'à la frontière
 * de stockage.
 */
export class Account {
    id: string
    email: string

    @Encrypted()
    secret: string

    constructor(input: AccountInput) {
        this.id = input.id
        this.email = input.email
        this.secret = input.secret
    }
}

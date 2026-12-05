import {KitRegistry} from "raiton/framework"
import {CommerceKit} from "./commerce.kit.ts"
import {helpdeskKit} from "./helpdesk.kit.ts"

// Le décorateur `@Kit()` enregistre `CommerceKit` à l'import. Un kit déclaré
// avec `defineKit()` doit être enregistré explicitement (le scanner le fait en
// développement pour un fichier `*.kit.ts`).
KitRegistry.register(helpdeskKit)

export {CommerceKit, helpdeskKit}

import {defineCli} from "raiton/core"

// Expose les commandes de @raiton/auth (`init`, `doctor`, `user`, `org`…)
// derrière `bun raiton auth ...`.
export default defineCli({
    packages: ["@raiton/auth"],
})

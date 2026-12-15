import {defineCli} from "raiton/core"

// Expose the @raiton/studio commands (`init`, `doctor`, `capabilities`,
// `serve`, `seed`, `hub`, `map`) behind `bun raiton studio ...`.
export default defineCli({
    packages: ["@raiton/studio"],
})

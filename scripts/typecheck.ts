#!/usr/bin/env bun
/**
 * Vérifie le typage de chaque exemple, dans son propre répertoire.
 */
import {readdir, stat} from "node:fs/promises"
import {join} from "node:path"

const examplesDir = join(import.meta.dir, "..", "examples")
const entries = (await readdir(examplesDir, {withFileTypes: true}))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

let failed = false

for (const directory of entries) {
    const cwd = join(examplesDir, directory)
    const tsconfig = join(cwd, "tsconfig.json")

    try {
        await stat(tsconfig)
    } catch {
        console.log(`↷ ${directory} (pas de tsconfig.json)`)
        continue
    }

    console.log(`→ ${directory}`)
    const process = Bun.spawn({
        cmd: ["bun", "x", "tsc", "-p", "tsconfig.json", "--noEmit"],
        cwd,
        stdout: "inherit",
        stderr: "inherit",
    })

    if (await process.exited !== 0) failed = true
}

if (failed) process.exit(1)
console.log("\nTypage terminé.")

#!/usr/bin/env bun
/**
 * Exécute les tests de chaque exemple dans son propre répertoire.
 *
 * Un exemple est autonome : `bun test` doit être lancé depuis sa racine pour
 * que la configuration Raiton et le workdir soient corrects.
 */
import {readdir, stat} from "node:fs/promises"
import {join} from "node:path"

const examplesDir = join(import.meta.dir, "..", "examples")
const only = process.argv.slice(2)
const entries = (await readdir(examplesDir, {withFileTypes: true}))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((directory) => only.length === 0 || only.some((value) => directory.includes(value)))
    .sort()

if (entries.length === 0) {
    console.error("Aucun exemple ne correspond au filtre.")
    process.exit(1)
}

const failures: string[] = []

for (const directory of entries) {
    const cwd = join(examplesDir, directory)

    try {
        await stat(join(cwd, "tests"))
    } catch {
        continue
    }

    console.log(`\n▶ ${directory}`)
    const process = Bun.spawn({
        cmd: ["bun", "test"],
        cwd,
        stdout: "inherit",
        stderr: "inherit",
    })

    if (await process.exited !== 0) failures.push(directory)
}

if (failures.length > 0) {
    console.error(`\nÉchec : ${failures.join(", ")}`)
    process.exit(1)
}

console.log("\nTous les exemples passent.")

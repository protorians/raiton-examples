#!/usr/bin/env bun
/**
 * Affiche le catalogue des exemples.
 *
 *   bun run catalog
 *   bun run catalog -- --json
 */
import {readdir, readFile} from "node:fs/promises"
import {join} from "node:path"

interface ExampleManifest {
    title: string
    description: string
    features: string[]
    tags?: string[]
    port: number
    status?: "ready" | "draft"
}

const root = join(import.meta.dir, "..")
const examplesDir = join(root, "examples")

const entries = (await readdir(examplesDir, {withFileTypes: true}))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

const examples = await Promise.all(entries.map(async (directory) => {
    const manifest = JSON.parse(
        await readFile(join(examplesDir, directory, "example.json"), "utf8"),
    ) as ExampleManifest

    return {directory, ...manifest}
}))

if (process.argv.includes("--json")) {
    console.log(JSON.stringify(examples, null, 2))
} else {
    console.log("| Exemple | Description | Fonctionnalités | Port | Statut |")
    console.log("| --- | --- | --- | ---: | --- |")
    for (const example of examples) {
        const title = `[\`${example.directory}\`](./examples/${example.directory})`
        const status = example.status === "ready" ? "prêt" : example.status ?? "prêt"
        console.log(
            `| ${title} | ${example.description} | ${example.features.join(", ")} | ${example.port} | ${status} |`,
        )
    }
}

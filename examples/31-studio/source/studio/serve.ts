import {startStudioServer} from "@raiton/studio"

import {createStudioWorkspace} from "./workspace.ts"

/**
 * Standalone Studio server with the full demo dataset.
 *
 * The embedded example mounts the same workspace under `studio.basePath` on the
 * application port; this entry point starts only Studio (API + SPA), which is
 * handy for exploring the UI without booting the host application.
 */
const kernel = await createStudioWorkspace()
const port = Number(process.env.STUDIO_PORT ?? process.env.PORT ?? 5732)
const host = process.env.STUDIO_HOST ?? "127.0.0.1"
const server = startStudioServer(kernel, {port, host})

console.log(`Raiton Studio demo listening on ${server.url}`)
console.log(`Health: ${server.url}/api/health`)
console.log(`Diagnostics: ${server.url}/api/diagnostics`)
console.log("Demo actors: loopback (admin), studio-demo-token, studio-acme-token, studio-globex-token")

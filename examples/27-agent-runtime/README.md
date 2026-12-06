# 27 — Agent runtime (framework)

**English** | [Français](./README.fr.md)

The framework `AgentRuntime`, no module and no network: a deterministic local
provider, a class-based agent decorated with `@Agent`, `@AgentTool` and two
ordered `@AgentGuardrail` methods, a per-run step budget, replayable traces and
a token ledger. Everything is exposed over HTTP and asserted offline.

For the `@raiton/agents` module (sessions, persistence, MCP bridging), see
[`25-agents-module`](../25-agents-module).

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5727`, global prefix `/api`
- No API key, no outbound call: the `demo` provider answers in-process.

## Run

```bash
bun install                # from the repository root
bun run dev:agent-runtime  # from the repository root
# or
cd examples/27-agent-runtime && bun run dev
```

The server listens on **http://localhost:5727** with the `/api` prefix. The
OpenAPI page is available at <http://localhost:5727/api/docs> outside
production (`NODE_ENV=production` skips the plugin).

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/assistant/agents` | Compact list of registered agents and their tool names |
| `GET` | `/api/assistant/agents/:name` | Full definition: instructions, tools, guardrails, model, budget |
| `POST` | `/api/assistant/guardrails/check` | Preflight: runs the `before-run` guardrails only, never the provider |
| `GET` | `/api/assistant/usage` | Cumulative token ledger of this process |
| `POST` | `/api/assistant` | Runs the `support` agent and returns output, usage, steps and traces |
| `GET` | `/api/docs` | OpenAPI page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

## HTTP contract

| Request | Status | Body / code | Notes |
| --- | ---: | --- | --- |
| `GET /api/assistant/agents` | `200` | `{"agents":[{"name":"support",…,"tools":["lookup-order"]}]}` | Sorted by registry order, one entry here |
| `GET /api/assistant/agents/support` | `200` | definition object (see below) | `guardrails` are listed in declaration order |
| `GET /api/assistant/agents/missing` | `404` | `AGENT_NOT_FOUND` | Message: `Agent inconnu : missing` |
| `GET /api/assistant/agents/SUPPORT` | `404` | `AGENT_NOT_FOUND` | Registry lookup is case-sensitive |
| `GET /api/assistant` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["POST"]` | Only `POST /` exists at this path |
| `POST /api/assistant/agents` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["GET"]` | The list path is read-only |
| `POST /api/assistant` `{"message":"Où est la commande order_42 ?"}` | `200` | 2 steps, `totalTokens: 72` | Tool call then final answer |
| `POST /api/assistant` `{"message":"Bonjour"}` | `200` | 1 step, `totalTokens: 30` | No tool requested by the provider |
| `POST /api/assistant` `{"message":"   "}` | `400` | `VALIDATION_ERROR` | Message is trimmed; whitespace only is invalid |
| `POST /api/assistant` `{}` | `400` | `VALIDATION_ERROR` | `Le champ message est requis` |
| `POST /api/assistant` message containing `secret` | `422` | `AGENT_GUARDRAIL_BLOCKED` | Blocked by `no-secrets` before the provider call |
| `POST /api/assistant` message of 281+ characters | `422` | `AGENT_GUARDRAIL_BLOCKED` | Blocked by `input-budget`; exactly 280 is accepted |
| `POST /api/assistant` `{"maxSteps":1}` | `422` | `AGENT_MAX_STEPS` | The budget ends before a final answer exists |
| `POST /api/assistant` `{"maxSteps":0 \| 9 \| 1.5 \| -1 \| "3"}` | `400` | `VALIDATION_ERROR` | Guard: integer in `1..8`, checked before any provider call |
| `POST /api/assistant/guardrails/check` valid message | `200` | `{"allowed":true,"blockedBy":null,"reason":null}` | A block is still a `200`: the request succeeded |
| `POST /api/assistant/guardrails/check` blocked | `200` | `{"allowed":false,"blockedBy":"no-secrets","reason":"…"}` | First refusing guardrail wins |
| `GET /api/assistant/usage` | `200` | `{"agent":"support","runs":n,…,"lastRunAt":"<ISO>"}` | Only successful runs are recorded |

Definition payload returned by `GET /api/assistant/agents/support`:

```json
{
  "name": "support",
  "description": "Assistant de suivi de commande",
  "instructions": "Utilise l'outil lookup-order quand l'utilisateur parle d'une commande.",
  "model": "demo-1",
  "provider": "demo",
  "maxSteps": 4,
  "tools": [
    {
      "name": "lookup-order",
      "description": "Retourne le statut et le transporteur d'une commande"
    }
  ],
  "guardrails": ["no-secrets", "input-budget"]
}
```

### Error codes

| Code | Status | Raised by | Meaning |
| --- | ---: | --- | --- |
| `VALIDATION_ERROR` | `400` | `AssistantController.requireMessage` / `optionalMaxSteps` | Missing/blank message or `maxSteps` out of `1..8` |
| `AGENT_NOT_FOUND` | `404` | `AgentRegistry.get()` in the controller | Unknown agent name (case-sensitive) |
| `AGENT_GUARDRAIL_BLOCKED` | `422` | `AgentRuntime.run()` | A `before-run` guardrail refused the input |
| `AGENT_MAX_STEPS` | `422` | `AgentRuntime.run()` | No final answer after `maxSteps` turns |
| `METHOD_NOT_ALLOWED` | `405` | Router | Wrong verb; `allowed` lists the supported ones |
| `NOT_FOUND` | `404` | Router | Unknown path |

Controller errors use the framework envelope and repeat the stable code in both
`code` and `errorCode`:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "AGENT_MAX_STEPS",
  "errorCode": "AGENT_MAX_STEPS",
  "statusCode": 422,
  "message": "Agent \"support\" did not produce a final answer after 1 step(s)",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/agents/",
  "hint": "Run `raiton explain <requestId>` to inspect the failing step.",
  "requestId": "…"
}
```

## Try it

```bash
curl http://localhost:5727/api/assistant/agents
# {"agents":[{"name":"support","description":"Assistant de suivi de commande",
#   "model":"demo-1","tools":["lookup-order"]}]}

curl http://localhost:5727/api/assistant/agents/support | jq '.guardrails'
# ["no-secrets", "input-budget"]

curl -X POST http://localhost:5727/api/assistant \
  -H 'content-type: application/json' \
  -d '{"message":"Où est la commande order_42 ?"}'
# {"runId":"0c6f…","agent":"support",
#  "output":"La commande order_42 est shipped (transporteur : Colissimo).",
#  "usage":{"promptTokens":48,"completionTokens":24,"totalTokens":72},
#  "steps":[{"index":0,"finishReason":"tool-calls",
#            "toolCalls":[{"name":"lookup-order",
#                          "result":{"id":"order_42","status":"shipped","carrier":"Colissimo"}}]},
#           {"index":1,"finishReason":"stop"}],
#  "trace":["run.start","step.start","provider.response","tool.start","tool.end",
#           "step.start","provider.response","run.end"]}

# A prompt without an order: one turn, no tool, provider-defined answer
curl -X POST http://localhost:5727/api/assistant \
  -H 'content-type: application/json' -d '{"message":"Bonjour"}'
# {"output":"Je peux consulter une commande si vous me donnez son identifiant.",…}

# Preflight: 200 with a decision, never a provider call
curl -X POST http://localhost:5727/api/assistant/guardrails/check \
  -H 'content-type: application/json' -d '{"message":"Voici mon secret : 1234"}'
# {"allowed":false,"blockedBy":"no-secrets","reason":"Les secrets ne doivent jamais être envoyés au modèle."}

# Budget too small to reach the final answer
curl -i -X POST http://localhost:5727/api/assistant \
  -H 'content-type: application/json' \
  -d '{"message":"Où est la commande order_42 ?","maxSteps":1}'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"AGENT_MAX_STEPS","statusCode":422,…}

curl http://localhost:5727/api/assistant/usage
# {"agent":"support","runs":2,"promptTokens":60,"completionTokens":42,
#  "totalTokens":102,"lastRunAt":"2026-…"}
```

## What this example shows

- `raiton.config.ts` — project config: `artifacts.types` includes `agent`,
  `agents.maxSteps: 8`, `ai.provider: "demo"`, `vault.enabled: false`.
- `source/main.ts` — builds the `Application`, registers `openApiPlugin()` in
  development and hands the app to the `ThreadInterface`.
- `source/ai/demo.provider.ts` — `defineProvider()` implementation. First call
  asks for `lookup-order`, second call (after the `tool` message) writes the
  answer. `orderIdFromPrompt()` reads `order_<id>` and falls back to `order_42`.
- `source/orders/orders.service.ts` — `@Injectable(SINGLETON)` data source of
  the tool. `find()` returns `{id, status: "unknown"}` for unknown identifiers.
- `source/agents/support.agent.ts` — `@Agent`, `@AgentTool("lookup-order")`,
  `@AgentGuardrail("no-secrets")` then `@AgentGuardrail("input-budget")`, plus
  the exported boundary `SUPPORT_MAX_INPUT_LENGTH = 280`.
- `source/assistant/assistant.service.ts` — composition root: `AgentRuntime`
  with the demo provider, `agentFromConstruct(SupportAgent)`, `ask(message,
  {maxSteps})` and `usageSummary()`.
- `source/controllers/assistant.controller.ts` — HTTP surface, `MAX_STEPS = 8`
  guard, `AGENT_GUARDRAIL_BLOCKED` / `AGENT_MAX_STEPS` → `422` mapping.
- `tests/agents.test.ts` — 18 integration tests through `Application.handle`
  and `MockReply`; no port is bound, each HTTP test builds its own app.
- `example.json` — catalogue metadata (title, features, tags, port).

## Key concepts

### A two-turn provider protocol

`demoProvider.chat()` looks at the last `user` message. If it mentions
`commande`/`order` and no `tool` message is present, it returns a `toolCalls`
entry and `finishReason: "tool-calls"`. Once the runtime appends the `tool`
message, the next call parses it and returns `finishReason: "stop"`. This is
enough to exercise the whole loop offline.

### Guardrail phases

Every guardrail is invoked three times: `before-run` (with `input`),
`before-tool` (with `tool` and `toolInput`) and `after-response` (with
`response`). A guardrail that returns `{allowed: false}` aborts the run with
`AGENT_GUARDRAIL_BLOCKED`; `before-run` refusals happen **before** the provider
is called, so a rejected prompt costs nothing. Returning `void` or
`{allowed: true}` continues, and `after-response` may rewrite content with
`{allowed: true, value: "…"}`.

### Guardrail order is declaration order

`agentFromConstruct()` preserves the order in which the methods were decorated:
`no-secrets` first, `input-budget` second. The first refusal wins, so a 300
character prompt that also contains "secret" is attributed to `no-secrets`.
Both methods only inspect `context.input`, which is only populated during
`before-run`.

### The 280-character boundary

`input-budget` refuses `context.input.length > 280`. Exactly 280 characters is
accepted, 281 is refused. The controller trims the message before calling the
service, so surrounding spaces do not count. This boundary is asserted at the
guardrail level, through the preflight route and through `POST /api/assistant`.

### Step budget

`maxSteps` resolves as `run options ?? agent.maxSteps (4) ?? runtime ?? 8`. The
controller accepts an optional `maxSteps` between `1` and `8`; anything else
(non-integer, `0`, `9`, negative) is a `400 VALIDATION_ERROR` raised before the
runtime is touched. With `maxSteps: 1` the provider asks for a tool, the loop
ends and no final answer exists, so the runtime throws `AGENT_MAX_STEPS`
(`422`). A run that ends this way records **no** usage line.

### Usage ledger

`AgentRuntime` writes each successful run to a `MemoryAiUsageStore`
(`runtime.usage`). `usageSummary()` filters by agent and exposes `runs`,
`promptTokens`, `completionTokens`, `totalTokens` and `lastRunAt`. The demo
provider is deterministic: `order_42` costs 48 prompt + 24 completion tokens
regardless of how many runs preceded it.

### Deterministic tool result

`lookup-order` delegates to the injected `OrdersService` (`order_42` shipped by
Colissimo, `order_43` delivered by Chronopost). Unknown identifiers return
`{id, status: "unknown"}` with no carrier, and the answer omits the carrier
clause: `La commande order_99 est unknown.`

### Trace ordering

A tool run emits `run.start`, `step.start`, `provider.response`, `tool.start`,
`tool.end`, `step.start`, `provider.response`, `run.end`. A single-turn run
emits the same sequence without the tool events. The HTTP response exposes the
event types only; the payloads stay server-side.

## Tests

```bash
bun run test
bun x tsc -p tsconfig.json --noEmit
```

18 tests, 108 assertions, grouped by concern:

- **Definition** — name, description, instructions, model, provider, budget,
  tool list, guardrail order, registry lookup (including a case mismatch).
- **Execution** — exact tool arguments and result, exact 2-step ordering, exact
  usage `48/24/72`, exact trace sequence, single-turn answer, unknown order,
  `AGENT_MAX_STEPS` with its `details`, replay determinism (same output, new
  `runId`).
- **Guardrails and memory** — runtime block with `details.guardrail`/`phase`/
  `reason`, 280/281 characters, phase isolation (`before-tool` ignored), order
  (`no-secrets` before `input-budget`), harness isolation, `MemoryAgentMemory`
  replace/filter/window semantics.
- **HTTP** — compact list and full detail payloads, `404` envelope, `405` with
  `allowed`, preflight `200`/blocked/out-of-budget/`400`, happy path with exact
  `usage`/`steps`/`trace`, `422` for guardrail and budget, `400` for every
  invalid `maxSteps`, usage increments only on accepted runs.

## Useful commands

```bash
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton agent list --json
bun raiton agent inspect support
bun raiton routes
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `422 AGENT_MAX_STEPS` on a normal prompt | `maxSteps: 1` (or the agent budget) cannot hold tool + answer |
| `422 AGENT_GUARDRAIL_BLOCKED` without "secret" | The prompt exceeds 280 characters after trimming |
| `400 VALIDATION_ERROR` on `maxSteps` | Not an integer in `1..8`; numbers sent as strings are rejected |
| `404 AGENT_NOT_FOUND` | Agent names are exact and case-sensitive (`support`) |
| Preflight says `allowed: true` but `POST` blocks | The preflight route only runs `before-run`; other phases fail later |
| Usage does not move | Blocked and budget-exhausted runs are not recorded |
| Empty `tools` for another agent | `@AgentTool` methods live on the definition, not in `AgentTools` |

## Next steps

- [`25-agents-module`](../25-agents-module) — the `@raiton/agents` module on top
  of this runtime (sessions, storage, MCP exposure).
- [`28-vault-runtime`](../28-vault-runtime) — the framework vault: envelopes,
  rotation, crypto-shredding.
- [`16-ai`](../16-ai) — the `@raiton/ai` gateway that provides real providers.

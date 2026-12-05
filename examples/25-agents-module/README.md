# 25 — Agent runtime module

**English** | [Français](./README.fr.md)

Deployable agent artifacts with **`@raiton/agents`**: decorators, tool
validation, bounded planning, human approval, traces and a deterministic fake
model.

> This example targets the **module** `@raiton/agents`. The framework-level
> agent example (`27-agent-runtime`) covers `AgentRuntime` from `raiton/framework`.

## Run

```bash
bun install
bun run dev:agents-module
# http://localhost:5748/api/agents/health
```

The default `fake-agent` model keeps the example offline and deterministic.

## HTTP contract

| Method | Path | Success | Errors (HTTP status + code) |
| --- | --- | --- | --- |
| `POST` | `/api/agents/support` | `200` — run envelope (`completed`, `failed`, `awaiting_approval`) | `422 INVALID_GOAL`, `422 INVALID_MAX_STEPS`, `422 INVALID_IDEMPOTENCY_KEY`, `409 AGENT-4008_IDEMPOTENCY_CONFLICT` |
| `GET` | `/api/agents/support` | `200` — harvested definition | `404 AGENT_NOT_FOUND`, `405 METHOD_NOT_ALLOWED` |
| `POST` | `/api/agents/approvals/:id` | `200` — resumed run envelope | `422 INVALID_DECISION`, `404 AGENT-5003_APPROVAL_NOT_FOUND`, `409 AGENT-5005_APPROVAL_ALREADY_DECIDED` |
| `GET` | `/api/agents/health` | `200` — kernel health report | — |

A run that fails inside the loop is still an HTTP `200`: the failure lives in
the envelope (`status: "failed"`, `errorCode`). Only setup and approval errors
become non-200 responses.

### Run envelope

| Field | Meaning |
| --- | --- |
| `status` | `completed`, `failed`, `awaiting_approval` (terminal states: `completed`, `failed`, `cancelled`, `budget_exhausted`) |
| `goal` | Goal actually used by the run, after `trim()` and fallback |
| `result` | Final answer, `null` on failure or pending approval |
| `errorCode` | Domain code such as `AGENT-4003_LOOP_LIMIT_EXCEEDED`, `null` on success |
| `approval` | `{id, status, toolName, expiresAt}` while pending, otherwise `null` |
| `usage` | `turns` (model turns, the unit of `maxSteps`), `toolCalls`, `tokens`, `steps` (trace lines) |
| `steps` | Ordered `{index, type, content, toolName, decision}`; `type` ∈ `thought`, `tool`, `observation`, `decision`, `approval`, `error`, `final` |
| `traceId` | Trace record id, stable when an idempotent key replays the run |

### Run error codes (inside a `200` envelope)

| Code | Trigger |
| --- | --- |
| `AGENT-4003_LOOP_LIMIT_EXCEEDED` | `maxSteps` or `maxToolCalls` reached; last step is `error` |
| `AGENT-3001_TOOL_NOT_FOUND` | The scripted model calls an unregistered tool |
| `AGENT-3004_TOOL_INPUT_INVALID` | Tool arguments violate `inputSchema` (validated before execution) |
| `AGENT-3007_TOOL_DENIED` / `AGENT-3003_TOOL_SCOPE_MISSING` | Tool outside the definition or missing scope |
| `AGENT-4004_BUDGET_EXCEEDED` | Declared token or cost ceiling reached |

### Input rules

- `goal` — optional string. Omitted, empty or whitespace-only falls back to
  `Où est ma commande A-42 ?`; any other type is `422 INVALID_GOAL`.
- `maxSteps` — optional integer `1..8`, overrides the artifact budget for that
  run only. `1` with a tool-calling script ends in `failed`.
- `idempotencyKey` — optional non-empty string. Same key + same payload returns
  the stored run untouched; a different payload is `409`.

## Examples

Run the support tool, then answer:

```bash
curl -X POST http://localhost:5748/api/agents/support \
  -H 'content-type: application/json' \
  -d '{"goal":"Où est ma commande A-42 ?"}'
```

```json
{
  "status": "completed",
  "goal": "Où est ma commande A-42 ?",
  "result": "Votre commande A-42 est expédiée.",
  "errorCode": null,
  "approval": null,
  "usage": {"turns": 2, "toolCalls": 1, "tokens": 0, "steps": 4},
  "steps": [
    {"index": 0, "type": "thought", "content": "Je consulte la commande.", "toolName": null, "decision": null},
    {"index": 1, "type": "tool", "content": "Appel de l'outil lookup_order", "toolName": "lookup_order", "decision": "allowed"},
    {"index": 2, "type": "observation", "content": "{\"orderId\":\"A-42\",\"status\":\"shipped\",\"carrier\":\"Raiton Express\"}", "toolName": "lookup_order", "decision": null},
    {"index": 3, "type": "final", "content": "Votre commande A-42 est expédiée.", "toolName": null, "decision": null}
  ],
  "traceId": "a25ff458-f351-4aea-b439-fb933696cae4"
}
```

Boundary — one model turn is not enough:

```bash
curl -X POST http://localhost:5748/api/agents/support \
  -H 'content-type: application/json' \
  -d '{"goal":"Où est ma commande A-42 ?","maxSteps":1}'
```

```json
{"status": "failed", "errorCode": "AGENT-4003_LOOP_LIMIT_EXCEEDED", "result": null, "usage": {"turns": 1, "toolCalls": 1}}
```

Approval lifecycle — a sensitive tool suspends the run:

```json
{
  "status": "awaiting_approval",
  "result": null,
  "approval": {"id": "6f0f…", "status": "pending", "toolName": "refund_order", "expiresAt": "…"},
  "steps": [{"index": 0, "type": "thought"}, {"index": 1, "type": "approval"}],
  "usage": {"turns": 1, "toolCalls": 0, "tokens": 0, "steps": 2}
}
```

```bash
curl -X POST http://localhost:5748/api/agents/approvals/6f0f… \
  -H 'content-type: application/json' \
  -d '{"decision":"approved","decidedBy":"ada@example.com"}'
```

The resumed run adds a `decision` line before `tool`, `observation` and
`final`. Replaying the same decision is idempotent; the opposite decision is
`409 AGENT-5005_APPROVAL_ALREADY_DECIDED`.

Read the registered definition:

```bash
curl http://localhost:5748/api/agents/support
```

```json
{
  "name": "support",
  "version": 1,
  "status": "draft",
  "tools": ["lookup_order", "refund_order"],
  "planning": {"strategy": "react", "maxSteps": 8, "maxToolCalls": 16, "timeoutMs": 120000},
  "budget": {"currency": "USD", "maxSteps": 4, "maxToolCalls": 2, "maxTokens": 4000},
  "approval": ["refund_order"]
}
```

## File by file

| File | Role |
| --- | --- |
| `source/agents/support.agent.ts` | `@Agent()` identity, budget (`maxSteps` 4, `maxToolCalls` 2, `maxTokens` 4000) and `approval.requiredFor`; `@Tool()` `lookup_order` (required `orderId`, `additionalProperties: false`) and `refund_order` (required `orderId`, `amount`). |
| `source/controllers/agents.controller.ts` | `defineArtifact()` harvested once per kernel (`WeakSet`), `kernel.run()`, `kernel.approve()`, `kernel.listAgents()`, agenda-neutral envelope, `HttpException` mapping of `isAgentError()` codes, input validation. |
| `source/main.ts` | Application on port `5748`, prefix `/api`, OpenAPI at `/docs` outside production. |
| `raiton.config.ts` | `agents.enabled`, `agents.mode: "single"`, artifacts scan. |
| `tests/agents.test.ts` | Kernel per test (`AgentRuntime.reset()`), scripted `FakeAgentModel`, envelope, step order, budget, tool errors, idempotency, approval, definition, health. |

`SupportAgent` is harvested once per kernel: `defineAgent`/`defineArtifact`
register version 1 only, so `GET /api/agents/support` always reports
`version: 1` and `status: "draft"` (never published).

## Tests

```bash
bun run test:agents-module
```

The suite covers: exact envelope shape, `thought → tool → observation → final`
ordering with indices, usage counters, default/trimmed goal, `422` input
errors, `maxSteps` boundaries (`1` and `8`), `TOOL_INPUT_INVALID` and
`TOOL_NOT_FOUND`, idempotent replay and conflict, `awaiting_approval` →
`completed`, idempotent and conflicting decisions, unknown approval, definition
read-back, `405` and health.

## Commands

```bash
bun run test:agents-module
bun raiton agent doctor
bun raiton agent list --json
```

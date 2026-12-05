# 25 — Module Agent runtime

[English](./README.md) | **Français**

Artefacts d'agents déployables avec **`@raiton/agents`** : décorateurs,
validation des tools, planning borné, approbation humaine, traces et modèle
factice déterministe.

> Cet exemple cible le **module** `@raiton/agents`. L'exemple d'agents du
> framework (`27-agent-runtime`) couvre `AgentRuntime` depuis `raiton/framework`.

## Lancer

```bash
bun install
bun run dev:agents-module
# http://localhost:5748/api/agents/health
```

Le modèle `fake-agent` par défaut garde l'exemple hors-ligne et déterministe.

## Contrat HTTP

| Méthode | Chemin | Succès | Erreurs (statut HTTP + code) |
| --- | --- | --- | --- |
| `POST` | `/api/agents/support` | `200` — enveloppe de run (`completed`, `failed`, `awaiting_approval`) | `422 INVALID_GOAL`, `422 INVALID_MAX_STEPS`, `422 INVALID_IDEMPOTENCY_KEY`, `409 AGENT-4008_IDEMPOTENCY_CONFLICT` |
| `GET` | `/api/agents/support` | `200` — définition harvestée | `404 AGENT_NOT_FOUND`, `405 METHOD_NOT_ALLOWED` |
| `POST` | `/api/agents/approvals/:id` | `200` — enveloppe du run repris | `422 INVALID_DECISION`, `404 AGENT-5003_APPROVAL_NOT_FOUND`, `409 AGENT-5005_APPROVAL_ALREADY_DECIDED` |
| `GET` | `/api/agents/health` | `200` — rapport de santé du kernel | — |

Un run qui échoue dans la boucle reste un HTTP `200` : l'échec vit dans
l'enveloppe (`status: "failed"`, `errorCode`). Seules les erreurs de setup et
d'approbation deviennent des réponses non-200.

### Enveloppe de run

| Champ | Signification |
| --- | --- |
| `status` | `completed`, `failed`, `awaiting_approval` (états terminaux : `completed`, `failed`, `cancelled`, `budget_exhausted`) |
| `goal` | Objectif réellement utilisé, après `trim()` et repli |
| `result` | Réponse finale, `null` en échec ou approbation en attente |
| `errorCode` | Code du domaine tel que `AGENT-4003_LOOP_LIMIT_EXCEEDED`, `null` en succès |
| `approval` | `{id, status, toolName, expiresAt}` en attente, sinon `null` |
| `usage` | `turns` (tours de modèle, unité de `maxSteps`), `toolCalls`, `tokens`, `steps` (lignes de trace) |
| `steps` | `{index, type, content, toolName, decision}` ordonnés ; `type` ∈ `thought`, `tool`, `observation`, `decision`, `approval`, `error`, `final` |
| `traceId` | Identifiant de trace, stable quand une clé d'idempotence rejoue le run |

### Codes d'erreur de run (dans une enveloppe `200`)

| Code | Déclencheur |
| --- | --- |
| `AGENT-4003_LOOP_LIMIT_EXCEEDED` | `maxSteps` ou `maxToolCalls` atteint ; la dernière étape est `error` |
| `AGENT-3001_TOOL_NOT_FOUND` | Le modèle scripté appelle un outil non enregistré |
| `AGENT-3004_TOOL_INPUT_INVALID` | Arguments hors `inputSchema` (validés avant exécution) |
| `AGENT-3007_TOOL_DENIED` / `AGENT-3003_TOOL_SCOPE_MISSING` | Outil hors définition ou scope manquant |
| `AGENT-4004_BUDGET_EXCEEDED` | Plafond de tokens ou de coût atteint |

### Règles d'entrée

- `goal` — chaîne optionnelle. Absent, vide ou blanc retombe sur
  `Où est ma commande A-42 ?` ; tout autre type donne `422 INVALID_GOAL`.
- `maxSteps` — entier optionnel `1..8`, remplace le budget de l'artefact pour
  ce run uniquement. `1` avec un script qui appelle un outil termine en
  `failed`.
- `idempotencyKey` — chaîne non vide optionnelle. Même clé + même payload
  renvoie le run stocké inchangé ; un payload différent donne `409`.

## Exemples

Appeler le tool puis répondre :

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

Borne — un seul tour de modèle ne suffit pas :

```bash
curl -X POST http://localhost:5748/api/agents/support \
  -H 'content-type: application/json' \
  -d '{"goal":"Où est ma commande A-42 ?","maxSteps":1}'
```

```json
{"status": "failed", "errorCode": "AGENT-4003_LOOP_LIMIT_EXCEEDED", "result": null, "usage": {"turns": 1, "toolCalls": 1}}
```

Cycle d'approbation — un tool sensible suspend le run :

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

Le run repris ajoute une ligne `decision` avant `tool`, `observation` et
`final`. Rejouer la même décision est idempotent ; la décision opposée donne
`409 AGENT-5005_APPROVAL_ALREADY_DECIDED`.

Lire la définition enregistrée :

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

## Fichier par fichier

| Fichier | Rôle |
| --- | --- |
| `source/agents/support.agent.ts` | Identité `@Agent()`, budget (`maxSteps` 4, `maxToolCalls` 2, `maxTokens` 4000) et `approval.requiredFor` ; `@Tool()` `lookup_order` (`orderId` requis, `additionalProperties: false`) et `refund_order` (`orderId`, `amount` requis). |
| `source/controllers/agents.controller.ts` | `defineArtifact()` harvesté une fois par kernel (`WeakSet`), `kernel.run()`, `kernel.approve()`, `kernel.listAgents()`, enveloppe stable, mapping `HttpException` des codes `isAgentError()`, validation d'entrée. |
| `source/main.ts` | Application sur le port `5748`, préfixe `/api`, OpenAPI sur `/docs` hors production. |
| `raiton.config.ts` | `agents.enabled`, `agents.mode: "single"`, scan des artefacts. |
| `tests/agents.test.ts` | Kernel par test (`AgentRuntime.reset()`), `FakeAgentModel` scripté, enveloppe, ordre des étapes, budget, erreurs d'outil, idempotence, approbation, définition, santé. |

`SupportAgent` est harvesté une fois par kernel : `defineAgent`/`defineArtifact`
n'enregistre que la version 1, donc `GET /api/agents/support` rapporte toujours
`version: 1` et `status: "draft"` (jamais publié).

## Tests

```bash
bun run test:agents-module
```

La suite couvre : forme exacte de l'enveloppe, ordre
`thought → tool → observation → final` avec les index, compteurs d'usage,
objectif par défaut et `trim()`, erreurs d'entrée `422`, bornes `maxSteps`
(`1` et `8`), `TOOL_INPUT_INVALID` et `TOOL_NOT_FOUND`, rejeu idempotent et
conflit, `awaiting_approval` → `completed`, décisions idempotente et
conflictuelle, approbation inconnue, relecture de la définition, `405` et
santé.

## Commandes

```bash
bun run test:agents-module
bun raiton agent doctor
bun raiton agent list --json
```

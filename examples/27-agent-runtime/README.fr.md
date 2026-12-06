# 27 — Runtime d'agents (framework)

[English](./README.md) | **Français**

Le runtime d'agents du framework, sans module ni réseau : un provider local
déterministe, un agent de classe décoré avec `@Agent`, `@AgentTool` et deux
`@AgentGuardrail` ordonnés, un budget d'étapes par run, des traces rejouables et
un registre de tokens. Tout est exposé en HTTP et vérifié hors ligne.

Pour le module `@raiton/agents` (sessions, persistance, pont MCP), voir
[`25-agents-module`](../25-agents-module).

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5727`, préfixe global `/api`
- Aucune clé d'API, aucun appel sortant : le provider `demo` répond en process.

## Lancer

```bash
bun install                 # depuis la racine du dépôt
bun run dev:agent-runtime   # depuis la racine du dépôt
# ou
cd examples/27-agent-runtime && bun run dev
```

Le serveur écoute sur **http://localhost:5727** avec le préfixe `/api`. La page
OpenAPI est disponible sur <http://localhost:5727/api/docs> hors production
(`NODE_ENV=production` désactive le plugin).

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/assistant/agents` | Liste compacte des agents enregistrés et de leurs outils |
| `GET` | `/api/assistant/agents/:name` | Définition complète : instructions, outils, guardrails, modèle, budget |
| `POST` | `/api/assistant/guardrails/check` | Préflight : exécute seulement les guardrails `before-run`, jamais le provider |
| `GET` | `/api/assistant/usage` | Registre cumulé des tokens du processus |
| `POST` | `/api/assistant` | Exécute l'agent `support` et renvoie sortie, usage, étapes et traces |
| `GET` | `/api/docs` | Page OpenAPI (hors production uniquement) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production uniquement) |

## Contrat HTTP

| Requête | Statut | Corps / code | Remarques |
| --- | ---: | --- | --- |
| `GET /api/assistant/agents` | `200` | `{"agents":[{"name":"support",…,"tools":["lookup-order"]}]}` | Ordre du registre, une entrée ici |
| `GET /api/assistant/agents/support` | `200` | objet définition (ci-dessous) | Les `guardrails` suivent l'ordre de déclaration |
| `GET /api/assistant/agents/missing` | `404` | `AGENT_NOT_FOUND` | Message : `Agent inconnu : missing` |
| `GET /api/assistant/agents/SUPPORT` | `404` | `AGENT_NOT_FOUND` | La recherche dans le registre est sensible à la casse |
| `GET /api/assistant` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["POST"]` | Seul `POST /` existe sur ce chemin |
| `POST /api/assistant/agents` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["GET"]` | Le chemin de liste est en lecture seule |
| `POST /api/assistant` `{"message":"Où est la commande order_42 ?"}` | `200` | 2 étapes, `totalTokens: 72` | Appel d'outil puis réponse finale |
| `POST /api/assistant` `{"message":"Bonjour"}` | `200` | 1 étape, `totalTokens: 30` | Aucun outil demandé par le provider |
| `POST /api/assistant` `{"message":"   "}` | `400` | `VALIDATION_ERROR` | Le message est `trim` ; des espaces seuls sont invalides |
| `POST /api/assistant` `{}` | `400` | `VALIDATION_ERROR` | `Le champ message est requis` |
| `POST /api/assistant` message contenant `secret` | `422` | `AGENT_GUARDRAIL_BLOCKED` | Bloqué par `no-secrets` avant l'appel provider |
| `POST /api/assistant` message de 281 caractères ou plus | `422` | `AGENT_GUARDRAIL_BLOCKED` | Bloqué par `input-budget` ; exactement 280 est accepté |
| `POST /api/assistant` `{"maxSteps":1}` | `422` | `AGENT_MAX_STEPS` | Le budget s'épuise avant l'existence d'une réponse finale |
| `POST /api/assistant` `{"maxSteps":0 \| 9 \| 1.5 \| -1 \| "3"}` | `400` | `VALIDATION_ERROR` | Garde : entier dans `1..8`, vérifié avant tout appel provider |
| `POST /api/assistant/guardrails/check` message valide | `200` | `{"allowed":true,"blockedBy":null,"reason":null}` | Un blocage reste un `200` : la requête a réussi |
| `POST /api/assistant/guardrails/check` bloqué | `200` | `{"allowed":false,"blockedBy":"no-secrets","reason":"…"}` | Le premier guardrail qui refuse gagne |
| `GET /api/assistant/usage` | `200` | `{"agent":"support","runs":n,…,"lastRunAt":"<ISO>"}` | Seuls les runs acceptés sont enregistrés |

Corps renvoyé par `GET /api/assistant/agents/support` :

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

### Codes d'erreur

| Code | Statut | Émis par | Signification |
| --- | ---: | --- | --- |
| `VALIDATION_ERROR` | `400` | `AssistantController.requireMessage` / `optionalMaxSteps` | Message absent ou vide, ou `maxSteps` hors de `1..8` |
| `AGENT_NOT_FOUND` | `404` | `AgentRegistry.get()` dans le contrôleur | Nom d'agent inconnu (sensible à la casse) |
| `AGENT_GUARDRAIL_BLOCKED` | `422` | `AgentRuntime.run()` | Un guardrail `before-run` a refusé l'entrée |
| `AGENT_MAX_STEPS` | `422` | `AgentRuntime.run()` | Aucune réponse finale après `maxSteps` tours |
| `METHOD_NOT_ALLOWED` | `405` | Routeur | Verbe incorrect ; `allowed` liste les verbes supportés |
| `NOT_FOUND` | `404` | Routeur | Chemin inconnu |

Les erreurs du contrôleur utilisent l'enveloppe du framework et répètent le code
stable dans `code` et `errorCode` :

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

## Essayer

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

# Un prompt sans commande : un seul tour, aucun outil, réponse du provider
curl -X POST http://localhost:5727/api/assistant \
  -H 'content-type: application/json' -d '{"message":"Bonjour"}'
# {"output":"Je peux consulter une commande si vous me donnez son identifiant.",…}

# Préflight : 200 avec une décision, jamais d'appel provider
curl -X POST http://localhost:5727/api/assistant/guardrails/check \
  -H 'content-type: application/json' -d '{"message":"Voici mon secret : 1234"}'
# {"allowed":false,"blockedBy":"no-secrets","reason":"Les secrets ne doivent jamais être envoyés au modèle."}

# Budget trop court pour atteindre la réponse finale
curl -i -X POST http://localhost:5727/api/assistant \
  -H 'content-type: application/json' \
  -d '{"message":"Où est la commande order_42 ?","maxSteps":1}'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"AGENT_MAX_STEPS","statusCode":422,…}

curl http://localhost:5727/api/assistant/usage
# {"agent":"support","runs":2,"promptTokens":60,"completionTokens":42,
#  "totalTokens":102,"lastRunAt":"2026-…"}
```

## Ce que montre l'exemple

- `raiton.config.ts` — configuration du projet : `artifacts.types` inclut
  `agent`, `agents.maxSteps: 8`, `ai.provider: "demo"`, `vault.enabled: false`.
- `source/main.ts` — construit l'`Application`, enregistre `openApiPlugin()` en
  développement et confie l'app au `ThreadInterface`.
- `source/ai/demo.provider.ts` — implémentation `defineProvider()`. Le premier
  appel demande `lookup-order`, le second (après le message `tool`) écrit la
  réponse. `orderIdFromPrompt()` lit `order_<id>` et retombe sur `order_42`.
- `source/orders/orders.service.ts` — source de données de l'outil,
  `@Injectable(SINGLETON)`. `find()` renvoie `{id, status: "unknown"}` pour un
  identifiant inconnu.
- `source/agents/support.agent.ts` — `@Agent`, `@AgentTool("lookup-order")`,
  `@AgentGuardrail("no-secrets")` puis `@AgentGuardrail("input-budget")`, et la
  borne exportée `SUPPORT_MAX_INPUT_LENGTH = 280`.
- `source/assistant/assistant.service.ts` — composition root : `AgentRuntime`
  avec le provider demo, `agentFromConstruct(SupportAgent)`, `ask(message,
  {maxSteps})` et `usageSummary()`.
- `source/controllers/assistant.controller.ts` — surface HTTP, garde
  `MAX_STEPS = 8`, correspondance `AGENT_GUARDRAIL_BLOCKED` /
  `AGENT_MAX_STEPS` → `422`.
- `tests/agents.test.ts` — 18 tests d'intégration via `Application.handle` et
  `MockReply` ; aucun port n'est ouvert, chaque test HTTP construit son app.
- `example.json` — métadonnées du catalogue (titre, features, tags, port).

## Concepts clés

### Un provider à deux tours

`demoProvider.chat()` lit le dernier message `user`. S'il mentionne
`commande`/`order` et qu'aucun message `tool` n'est présent, il renvoie une
entrée `toolCalls` avec `finishReason: "tool-calls"`. Une fois le message `tool`
ajouté par le runtime, l'appel suivant l'analyse et renvoie
`finishReason: "stop"`. C'est suffisant pour exercer toute la boucle hors ligne.

### Les phases de guardrail

Chaque guardrail est invoqué trois fois : `before-run` (avec `input`),
`before-tool` (avec `tool` et `toolInput`) et `after-response` (avec
`response`). Un guardrail qui renvoie `{allowed: false}` interrompt le run avec
`AGENT_GUARDRAIL_BLOCKED` ; un refus en `before-run` a lieu **avant** l'appel
provider, donc un prompt rejeté ne coûte rien. Renvoyer `void` ou
`{allowed: true}` poursuit, et `after-response` peut réécrire le contenu avec
`{allowed: true, value: "…"}`.

### L'ordre des guardrails est l'ordre de déclaration

`agentFromConstruct()` préserve l'ordre de décoration des méthodes :
`no-secrets` d'abord, `input-budget` ensuite. Le premier refus gagne : un prompt
de 300 caractères contenant aussi « secret » est donc attribué à `no-secrets`.
Les deux méthodes n'inspectent que `context.input`, renseigné uniquement en
`before-run`.

### La borne de 280 caractères

`input-budget` refuse `context.input.length > 280`. Exactement 280 caractères
sont acceptés, 281 sont refusés. Le contrôleur `trim` le message avant d'appeler
le service : les espaces autour ne comptent pas. Cette borne est vérifiée au
niveau du guardrail, via la route de préflight et via `POST /api/assistant`.

### Budget d'étapes

`maxSteps` se résout en `options du run ?? agent.maxSteps (4) ?? runtime ?? 8`.
Le contrôleur accepte un `maxSteps` optionnel entre `1` et `8` ; tout le reste
(non entier, `0`, `9`, négatif) est un `400 VALIDATION_ERROR` levé avant
d'atteindre le runtime. Avec `maxSteps: 1`, le provider demande un outil, la
boucle se termine et aucune réponse finale n'existe : le runtime lève
`AGENT_MAX_STEPS` (`422`). Un run terminé ainsi n'enregistre **aucune** ligne
d'usage.

### Registre d'usage

`AgentRuntime` écrit chaque run accepté dans un `MemoryAiUsageStore`
(`runtime.usage`). `usageSummary()` filtre par agent et expose `runs`,
`promptTokens`, `completionTokens`, `totalTokens` et `lastRunAt`. Le provider
demo est déterministe : `order_42` coûte 48 tokens de prompt et 24 de
complétion, quel que soit le nombre de runs précédents.

### Résultat d'outil déterministe

`lookup-order` délègue au `OrdersService` injecté (`order_42` shipped par
Colissimo, `order_43` delivered par Chronopost). Un identifiant inconnu renvoie
`{id, status: "unknown"}` sans transporteur, et la réponse omet la clause
transporteur : `La commande order_99 est unknown.`

### Ordre des traces

Un run avec outil émet `run.start`, `step.start`, `provider.response`,
`tool.start`, `tool.end`, `step.start`, `provider.response`, `run.end`. Un run
en un seul tour émet la même séquence sans les événements d'outil. La réponse
HTTP n'expose que les types d'événements ; les charges restent côté serveur.

## Tests

```bash
bun run test
bun x tsc -p tsconfig.json --noEmit
```

18 tests, 108 assertions, groupés par préoccupation :

- **Définition** — nom, description, instructions, modèle, provider, budget,
  liste d'outils, ordre des guardrails, recherche dans le registre (dont une
  casse différente).
- **Exécution** — arguments et résultat exacts de l'outil, ordre exact des 2
  étapes, usage exact `48/24/72`, séquence de traces exacte, réponse en un tour,
  commande inconnue, `AGENT_MAX_STEPS` avec ses `details`, déterminisme du
  replay (même sortie, nouveau `runId`).
- **Guardrails et mémoire** — blocage runtime avec `details.guardrail`/
  `phase`/`reason`, 280/281 caractères, isolation des phases (`before-tool`
  ignoré), ordre (`no-secrets` avant `input-budget`), isolation du harness,
  sémantique remplacement/filtre/fenêtre de `MemoryAgentMemory`.
- **HTTP** — charges exactes de la liste compacte et du détail, enveloppe `404`,
  `405` avec `allowed`, préflight `200`/bloqué/hors budget/`400`, chemin heureux
  avec `usage`/`steps`/`trace` exacts, `422` pour guardrail et budget, `400`
  pour chaque `maxSteps` invalide, incrément d'usage uniquement sur les runs
  acceptés.

## Commandes utiles

```bash
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton agent list --json
bun raiton agent inspect support
bun raiton routes
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `422 AGENT_MAX_STEPS` sur un prompt normal | `maxSteps: 1` (ou le budget de l'agent) ne peut pas contenir outil + réponse |
| `422 AGENT_GUARDRAIL_BLOCKED` sans « secret » | Le prompt dépasse 280 caractères après `trim` |
| `400 VALIDATION_ERROR` sur `maxSteps` | Pas un entier dans `1..8` ; un nombre envoyé en chaîne est refusé |
| `404 AGENT_NOT_FOUND` | Les noms d'agent sont exacts et sensibles à la casse (`support`) |
| Le préflight dit `allowed: true` mais `POST` bloque | La route de préflight n'exécute que `before-run` ; les autres phases échouent plus tard |
| L'usage ne bouge pas | Les runs bloqués ou épuisés ne sont pas enregistrés |
| `tools` vide pour un autre agent | Les méthodes `@AgentTool` vivent sur la définition, pas dans `AgentTools` |

## Étapes suivantes

- [`25-agents-module`](../25-agents-module) — le module `@raiton/agents`
  au-dessus de ce runtime (sessions, stockage, exposition MCP).
- [`28-vault-runtime`](../28-vault-runtime) — le coffre du framework :
  enveloppes, rotation, crypto-shredding.
- [`16-ai`](../16-ai) — la passerelle `@raiton/ai` qui fournit de vrais
  providers.

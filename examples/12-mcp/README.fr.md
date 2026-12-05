# 12 — MCP

[English](./README.md) | **Français**

Un serveur **Model Context Protocol** exposé en Streamable HTTP : outils JSON-RPC,
prompts, ressources, templates de ressources, scopes, outils destructifs masqués
par défaut et journal d'audit par appel.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5722`, préfixe global `/api`
- Endpoint : `POST /api/mcp` (JSON-RPC) et `GET /api/mcp` (handshake de session)

```bash
bun install            # depuis la racine du dépôt
bun run dev:mcp        # depuis la racine du dépôt
# ou
cd examples/12-mcp && bun run dev
```

`source/mcp/catalog.mcp.ts` est un artifact `*.mcp.ts` : le scanner enregistre le
serveur et monte les routes POST (`path: "/mcp"`) et GET. Rien n'est câblé à la
main dans `source/main.ts`. En test, `mcpPlugin({path: "/mcp", enableGet: true})`
monte le même endpoint sur une `Application` en mémoire.

## Transport HTTP

| Méthode | Chemin | Corps | Statuts | Remarques |
| --- | --- | --- | --- | --- |
| `POST` | `/api/mcp` | objet JSON-RPC ou tableau (lot) | `200`, `202`, `406` | Corps non JSON-RPC → `200` avec `-32700` |
| `GET` | `/api/mcp` | — | `200` | Handshake : `{status: "connected", sessionId}` |

Chaque réponse porte un en-tête `mcp-session-id`. Un client peut envoyer son
propre `mcp-session-id` : le serveur le renvoie tel quel, sinon un nouvel id est
généré.

| Situation | Statut | Corps |
| --- | --- | --- |
| Requête réussie | `200` | `{jsonrpc, id, result}` |
| Lot de requêtes | `200` | tableau de réponses, une par requête, dans l'ordre |
| Notification (sans `id`) | `202` | chaîne vide `""` |
| `protocolVersion` non supportée | `406` | `{error: {code: -32600, …}}` |
| Enveloppe non JSON-RPC | `200` | `{error: {code: -32700, message: "Invalid JSON-RPC request"}}` |

## Opérations du protocole

| Méthode | Paramètres | Résultat |
| --- | --- | --- |
| `initialize` | `protocolVersion` | `protocolVersion`, `serverInfo`, `capabilities`, `instructions` |
| `ping` | — | `{}` |
| `tools/list` | — | `{tools: [{name, description, inputSchema, annotations}]}` |
| `tools/call` | `{name, arguments}` | enveloppe de résultat d'outil (ci-dessous) |
| `prompts/list` | — | `{prompts: [{name, description, arguments}]}` |
| `prompts/get` | `{name, arguments}` | `{messages: [{role, content: {type: "text", text}}]}` |
| `resources/list` | — | `{resources: [{uri, name, description, mimeType}]}` |
| `resources/templates/list` | — | `{resourceTemplates: [{uriTemplate, name, description, mimeType}]}` |
| `resources/read` | `{uri}` | `{contents: [{uri, mimeType, text}]}` |
| `notifications/initialized` | — | aucune réponse, statut `202` |

`initialize` déclare `{tools: {listChanged: false}, prompts: {listChanged: false},
resources: {subscribe: false, listChanged: false}}` et renvoie la version
négociée. Les versions supportées sont `2024-11-05` (défaut), `2025-03-26`,
`2025-06-18` et `2025-11-25` ; toute autre valeur est refusée avec `406`.

### Codes d'erreur JSON-RPC

| Code | Signification | Exemple |
| --- | --- | --- |
| `-32700` | Enveloppe non JSON-RPC | corps sans `method` |
| `-32600` | Version de protocole non supportée | `initialize` avec `1999-01-01` (`406`) |
| `-32601` | Méthode, outil, prompt ou ressource inconnu | `Method not found: foo` |
| `-32602` | Paramètre requis manquant | `Tool name required`, `Resource URI required` |
| `-32603` | Erreur interne non gérée | crash d'un handler |

## Outils

| Outil | Arguments (`inputSchema`) | Scopes | Annotations |
| --- | --- | --- | --- |
| `search_products` | `query` string, 1–80 caractères, requis · `limit` entier, 1–20, optionnel | — | `readOnlyHint: true` |
| `get_product` | `id` string, requis | — | `readOnlyHint: true` |
| `add_stock` | `id` string, requis · `amount` nombre `> 0`, requis | `catalog:write` | `idempotentHint: true` |
| `delete_product` | `id` string, requis | — | `destructiveHint: true` — **masqué par défaut** |

`search_products` et `add_stock` publient un `inputSchema` TypeBox explicite
(titres `SearchProductsInput` / `AddStockInput`). Ce contrat fait autorité : il
est renvoyé tel quel par `tools/list` et les arguments sont validés contre lui
**avant** l'exécution du handler. `get_product` et `delete_product` publient un
schéma dérivé de leurs déclarations `@McpArg`.

### Enveloppe de résultat d'outil

Succès (`isError: false`), avec `structuredContent` dupliqué en texte JSON :

```json
{
  "content": [{"type": "text", "text": "{\"items\":[…],\"count\":1}"}],
  "structuredContent": {"items": [{"id": "p-keyboard", "name": "Clavier mécanique", "price": 129.9, "stock": 12}], "count": 1},
  "isError": false
}
```

Échec — validation (`MCP_INVALID_ARGUMENTS`) ou scope (`MCP_FORBIDDEN`). Notez le
`code` stable, les `details` exploitables et le `schema` fautif :

```json
{
  "content": [{"type": "text", "text": "Invalid arguments for tool: search_products"}],
  "structuredContent": {
    "error": true,
    "code": "MCP_INVALID_ARGUMENTS",
    "message": "Invalid arguments for tool: search_products",
    "details": [{"path": "limit", "code": "invalid_number", "expected": "integer (>= 1, <= 20)", "received": "21", "message": "Expected integer to be less or equal to 20"}],
    "schema": {"title": "SearchProductsInput", "type": "object", "required": ["query"], "properties": {"…": "…"}}
  },
  "isError": true
}
```

Un handler qui lève une exception produit une erreur textuelle seule — sans
`structuredContent` :

```json
{"content": [{"type": "text", "text": "Error: Produit introuvable : ghost"}], "isError": true}
```

## Prompts, ressources et templates

| Type | Nom | Arguments | Contenu |
| --- | --- | --- | --- |
| Prompt | `product-brief` | `id` (requis) | Brief produit en français : nom, id, prix, stock |
| Ressource | `catalog://summary` | — | `{products: 3, units: 18, value: 4152.8}` |
| Template | `product://{id}` | `id` | Le produit, ou `{id, error: "not found"}` |

## Essayer

```bash
# Initialisation
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'

# Liste des outils (delete_product reste masqué)
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# Appel d'un outil en lecture seule
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_products","arguments":{"query":"clavier","limit":3}}}'

# Outil protégé par scope : sans l'en-tête, l'appel est refusé et le stock intact
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -H 'x-mcp-scopes: catalog:write' \
  -H 'x-mcp-actor: demo-agent' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"add_stock","arguments":{"id":"p-keyboard","amount":3}}}'

# Ressource et template
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"catalog://summary"}}'
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"product://p-monitor"}}'

# Handshake de session
curl -si http://localhost:5722/api/mcp | head -5
```

## Ce que montre l'exemple

| Fichier | Rôle |
| --- | --- |
| `source/catalog/product.types.ts` | Forme `Product` : `id`, `name`, `price`, `stock` |
| `source/catalog/catalog.service.ts` | `CatalogService` (singleton) : `search`, `get`, `addStock`, `remove`, `summary`, `reset` ; exporte `SEARCH_DEFAULT_LIMIT` (5) et `SEARCH_MAX_LIMIT` (20) |
| `source/mcp/catalog.mcp.ts` | Déclarations `@McpServer` + `@McpTool` / `@McpPrompt` / `@McpResource` / `@McpResourceTemplate` et contrats `inputSchema` TypeBox |
| `source/main.ts` | Démarre l'`Application` ; aucune route MCP n'est déclarée à la main |
| `tests/mcp.test.ts` | 27 tests d'intégration via `Application.handle` et un `MockReply` |

Le service garde le catalogue en mémoire : 3 produits (`p-keyboard` 129.9 × 12,
`p-monitor` 349 × 4, `p-desk` 599 × 2), donc `summary()` renvoie toujours `18`
unités et `4152.8` de valeur de stock. `search()` est insensible à la casse,
cherche dans `name` et `id`, trie par nom avec `localeCompare`, renvoie 5
résultats par défaut et borne `limit` à `[1, 20]`. `addStock()` refuse un montant
non fini ou non strictement positif et ne descend jamais sous zéro.

## Sûreté

- **Default-deny destructif.** `delete_product` porte
  `annotations.destructiveHint: true`. Il est absent de `tools/list` et son appel
  renvoie `-32601 Tool not found` tant que `mcp.exposeDestructive` n'est pas activé
  dans `raiton.config.ts` (ou via
  `RaitonConfig.current.set("mcp", {exposeDestructive: true})` en test).
- **Scopes.** `add_stock` exige `catalog:write`, lu depuis `x-mcp-scopes` (HTTP)
  ou le contexte du transport stdio. Sans scope, l'appel renvoie `MCP_FORBIDDEN`
  avec `details.required` et ne modifie rien.
- **Validation avant effet de bord.** Les arguments sont vérifiés contre
  l'`inputSchema` publié ; `limit: 0`, `limit: 21` ou un `amount` négatif
  n'atteignent jamais un handler.
- **Rate limit.** `mcp.rateLimitPerMinute` (120 ici) borne les appels par outil et
  répond `MCP_RATE_LIMITED`.
- **Audit.** Chaque appel journalise `[mcp:audit]` (serveur, outil, acteur,
  transport, durée, succès) sans exposer les payloads.

## CLI

```bash
bun raiton mcp list
bun raiton mcp inspect catalog
bun raiton mcp test catalog.search_products --args '{"query":"clavier"}'
bun raiton mcp serve catalog --stdio
bun raiton mcp serve catalog --http --port 5722 --token demo
bun raiton mcp conformance catalog --json
```

`serve --stdio` permet à un client local de lancer le même serveur comme
sous-processus ; `conformance` exécute la même suite sur les deux transports.

## Intégration dans un client MCP

Déclarez l'endpoint HTTP `http://localhost:5722/api/mcp` dans votre client
(Claude Desktop, IDE, agent), ou le transport stdio :

```json
{
  "mcpServers": {
    "catalog": {
      "command": "bun",
      "args": ["raiton", "mcp", "serve", "catalog", "--stdio"],
      "cwd": "examples/12-mcp"
    }
  }
}
```

## Tests

```bash
bun run test
```

La suite monte `mcpPlugin` sur une `Application` en mémoire (aucun port) et
couvre :

- les métadonnées des décorateurs : identité du serveur, noms d'outils, scopes,
  annotations ;
- `initialize` (capacités, écho de version) et version non supportée → `406` ;
- `ping`, enveloppe invalide → `-32700`, notification → `202` + `""`, lots ;
- `tools/list` : ordre, outil destructif masqué, bornes de l'`inputSchema` publié ;
- `tools/call` : payloads exacts, recherche insensible à la casse, tri par nom,
  limite par défaut et explicite, `MCP_INVALID_ARGUMENTS` pour `limit` / `amount`
  / argument manquant, `MCP_FORBIDDEN` sans scope, `add_stock` avec scope,
  exception → erreur textuelle seule ;
- `delete_product` refusé quand masqué, exposé via `RaitonConfig` ;
- outil inconnu → `-32601`, nom d'outil manquant → `-32602` ;
- prompts (texte exact, prompt inconnu), ressources (chiffres de
  `catalog://summary`), résolution de template (`product://ghost`), URI inconnue
  et URI absente ;
- handshake `GET /api/mcp`, génération et écho du session id.

## Étapes suivantes

- [13-graphql](../13-graphql) — une autre surface de protocole sur les mêmes
  services
- [11-plugins](../11-plugins) — comment un plugin comme `mcpPlugin` monte ses
  routes
- [01-hello-world](../01-hello-world) — l'`Application` minimale

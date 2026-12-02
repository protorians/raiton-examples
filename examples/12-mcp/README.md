# 12 — MCP

Serveur **Model Context Protocol** en Streamable HTTP : outils, prompts,
ressources, scopes, masquage des outils destructifs et audit.

## Lancer l'exemple

```bash
bun run dev:mcp
```

Serveur : **http://localhost:5722**, préfixe `/api`.

Endpoint MCP : `POST http://localhost:5722/api/mcp` (et `GET` pour le handshake
de session).

Le fichier `source/mcp/catalog.mcp.ts` est un artifact `*.mcp.ts` : le scanner
l'enregistre et ajoute automatiquement les routes POST/GET. Aucun montage dans
`source/main.ts` n'est nécessaire.

## Éléments exposés

| Type | Nom | Détail |
| --- | --- | --- |
| Tool | `search_products` | Recherche par nom/id, annotations `readOnlyHint` |
| Tool | `get_product` | Détail d'un produit |
| Tool | `add_stock` | Scope `catalog:write`, `idempotentHint` |
| Tool | `delete_product` | **Destructif**, masqué par défaut |
| Prompt | `product-brief` | Brief produit pour un agent |
| Ressource | `catalog://summary` | Produits, unités et valeur du stock |
| Template | `product://{id}` | Lecture d'un produit par identifiant |

Le service `CatalogService` est injecté dans le serveur MCP et partage son état
avec un éventuel contrôleur HTTP.

## Protocole

Le endpoint parle JSON-RPC 2.0 :

```bash
# Initialisation
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}'

# Liste des outils
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# Appel d'un outil
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_products","arguments":{"query":"clavier"}}}'

# Outil protégé par scope
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -H 'x-mcp-scopes: catalog:write' \
  -H 'x-mcp-actor: demo-agent' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"add_stock","arguments":{"id":"p-keyboard","amount":3}}}'

# Ressource
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"catalog://summary"}}'
```

Un appel réussi renvoie `content` (texte JSON) et `structuredContent` (objet
exploitable par l'agent). Une erreur métier ou de validation renvoie
`isError: true` avec un code stable (`MCP_INVALID_ARGUMENTS`, `MCP_FORBIDDEN`,
`MCP_RATE_LIMITED`, `MCP_OUTPUT_VALIDATION_ERROR`).

## Sûreté

- **Default-deny destructif** : `delete_product` porte
  `annotations.destructiveHint: true`. Il n'apparaît pas dans `tools/list` et
  `tools/call` renvoie `Tool not found` tant que `mcp.exposeDestructive` n'est
  pas activé.
- **Scopes** : `add_stock` exige `catalog:write`. Le scope est lu depuis
  `x-mcp-scopes` (HTTP) ou le contexte du transport stdio. Sans scope, l'appel
  renvoie `MCP_FORBIDDEN` et ne modifie rien.
- **Validation** : `@McpArg` construit le schéma JSON des arguments ; les
  arguments requis sont refusés avant l'exécution du handler.
- **Rate limit** : `mcp.rateLimitPerMinute` borne les appels par outil.
- **Audit** : chaque appel produit une entrée `[mcp:audit]` (serveur, outil,
  acteur, durée, succès) sur stderr, sans exposer les secrets.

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
sous-processus. `conformance` exécute la même suite sur les deux transports.

## Intégration dans un client MCP

Déclarez le serveur HTTP `http://localhost:5722/api/mcp` dans votre client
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

Les tests montent `mcpPlugin({path: "/mcp", enableGet: true})` sur une
`Application` en mémoire et couvrent :

- métadonnées du serveur et de ses éléments ;
- `initialize` et refus d'une version non supportée (`406`) ;
- `tools/list` avec masquage du destructif et schéma d'arguments ;
- `tools/call` réussi, validation, scopes et audit ;
- prompts, ressources et templates ;
- handshake `GET` et header `mcp-session-id`.

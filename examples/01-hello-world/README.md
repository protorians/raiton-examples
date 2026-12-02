# 01 — Hello world

Le plus petit projet Raiton utile : une `Application`, un contrôleur découvert
automatiquement et une route déclarée manuellement.

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:hello      # depuis la racine
# ou
cd examples/01-hello-world && bun run dev
```

Le serveur écoute sur **http://localhost:5711**, préfixe global `/api`.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/hello` | Message de bienvenue |
| `GET` | `/api/hello/:name` | Message personnalisé avec un paramètre d'URL |
| `GET` | `/api/ping` | Route manuelle `app.get(...)` |
| `GET` | `/api/docs` | Documentation OpenAPI (développement) |

```bash
curl http://localhost:5711/api/hello
curl http://localhost:5711/api/hello/Ada
curl http://localhost:5711/api/ping
```

## Ce que montre l'exemple

- `source/main.ts` : bootstrapper qui crée l'`Application`, enregistre OpenAPI et
  relie l'application au `ThreadInterface`.
- `source/controllers/hello.controller.ts` : contrôleur `@Controllable("/hello")`
  avec `@Get`, `@Param` et un contrat de sortie `@Output`.
- `source/routes.ts` : route simple sans contrôleur.
- `tests/hello.test.ts` : test d'intégration via `Application.handle`, sans
  ouvrir de port.

## Commandes utiles

```bash
bun run test
bun raiton routes
bun raiton inspect --json
bun raiton doctor
```

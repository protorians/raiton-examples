# 02 — Routing

Tour d'horizon du routeur Raiton : paramètres d'URL, query string, corps de
requête, méthodes HTTP, statuts et routes manuelles.

## Lancer

```bash
bun run dev:routing
```

Serveur : **http://localhost:5712**, préfixe `/api`.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/catalog?page=1&limit=10` | Liste paginée |
| `GET` | `/api/catalog/:id` | Détail ou `404 ARTICLE_NOT_FOUND` |
| `POST` | `/api/catalog` | Création, réponse `201` |
| `PATCH` | `/api/catalog/:id` | Mise à jour partielle |
| `DELETE` | `/api/catalog/:id` | Suppression, réponse `204` |
| `GET` | `/api/time` | Route manuelle |
| `GET` | `/api/echo/:id?lang=fr` | Contexte brut (params + query) |

```bash
curl 'http://localhost:5712/api/catalog?page=2&limit=2'
curl http://localhost:5712/api/catalog/4
curl -X POST http://localhost:5712/api/catalog \
  -H 'content-type: application/json' \
  -d '{"title":"Station d’accueil","category":"connectique"}'
curl -X PATCH http://localhost:5712/api/catalog/2 \
  -H 'content-type: application/json' \
  -d '{"inStock":false}'
curl -i -X DELETE http://localhost:5712/api/catalog/2
```

## Ce que montre l'exemple

- `@Param`, `@Query` et `@Body` pour lire les entrées.
- `HttpException` avec code métier (`ARTICLE_NOT_FOUND`) et statut HTTP réel.
- Objet retourné avec `statusCode: 201` / `204` pour piloter le statut.
- `app.get(...)` et accès direct à `context.params` / `context.req.query`.
- Une instance de contrôleur par application ; l'état est en mémoire.

## Tests

```bash
bun run test
```

Les tests créent une `Application` neuve par scénario : ils ne dépendent ni du
port ni de l'ordre d'exécution.

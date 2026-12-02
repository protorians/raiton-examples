# 04 — Validation & contrats

Validation **schema-first** avec la façade TypeBox de `raiton/contracts`. Le même
schéma produit le type TypeScript, la validation runtime, la documentation
OpenAPI et les exemples invocables.

## Lancer

```bash
bun run dev:contracts
```

Serveur : **http://localhost:5714**, préfixe `/api`.

## Routes

| Méthode | Chemin | Contrat d'entrée | Contrat de sortie |
| --- | --- | --- | --- |
| `GET` | `/api/users` | — | `User[]` |
| `GET` | `/api/users/:id` | `params.id` UUID | `User` |
| `POST` | `/api/users` | `CreateUserSchema` | `User` (`201`) |
| `PATCH` | `/api/users/:id` | `params.id` + `UpdateUserSchema` | `User` |

```bash
curl http://localhost:5714/api/users

curl -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"grace@example.com","name":"Grace Hopper","age":30}'

# Requête refusée avant le handler
curl -i -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"invalide","name":"A"}'
```

Réponse d'erreur stable :

```json
{
  "error": true,
  "code": "VALIDATION_ERROR",
  "message": "Invalid request",
  "statusCode": 400,
  "details": [
    {"path": "email", "code": "invalid_format", "message": "…"}
  ]
}
```

## Ce que montre l'exemple

- `t.object`, `t.string({format: "email"})`, `t.integer({minimum: 18})`,
  `t.union`, `t.array` et `t.optional`.
- `Infer<typeof Schema>` pour déduire les types TypeScript.
- `@Input(schema)` pour valider le corps, `@Input({params, body})` pour valider
  plusieurs parties avec des chemins préfixés (`params.id`).
- `@Output(schema)` pour documenter et vérifier la sortie.
- `@Example(...)` pour publier un exemple utilisable par `bun raiton verify`.
- `validateContract` pour tester un schéma sans passer par HTTP.

## Commandes utiles

```bash
bun run test
bun run verify            # utilise les @Example déclarés
bun raiton openapi export --out openapi.json
```

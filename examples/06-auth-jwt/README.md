# 06 — Auth JWT

Authentification **opt-in** avec une stratégie JWT HS256, des rôles, des scopes,
une route publique et une route optionnelle.

## Préparer l'environnement

```bash
cp .env.example .env
bun run dev:auth
```

Serveur : **http://localhost:5716**, préfixe `/api`.

Le secret est lu depuis `AUTH_JWT_SECRET` (voir `raiton.config.ts`). En
production, utilisez un fournisseur d'identité et privilégiez RS256/JWKS.

## Générer un token de démonstration

```bash
bun run token           # membre
bun run token admin     # administrateur, scope reports:read
```

## Routes

| Méthode | Chemin | Politique |
| --- | --- | --- |
| `GET` | `/api/auth/public` | Publique (`@Public`) |
| `GET` | `/api/auth/me` | JWT obligatoire |
| `GET` | `/api/auth/admin` | JWT + rôle `admin` |
| `GET` | `/api/auth/reports` | JWT + scope `reports:read` |
| `GET` | `/api/auth/optional` | JWT optionnel |

```bash
TOKEN=$(bun run token)
ADMIN=$(bun run token admin)

curl http://localhost:5716/api/auth/public
curl -i http://localhost:5716/api/auth/me

curl -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/me
curl -i -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/admin

curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/admin
curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/reports

curl http://localhost:5716/api/auth/optional
curl -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/optional
```

## Ce que montre l'exemple

- `auth.enabled` et `auth.strategies.jwt` dans `raiton.config.ts`, avec les
  secrets lus depuis l'environnement.
- `@Authenticate("jwt")` sur le contrôleur pour protéger toutes les routes.
- `@Public()` pour exclure une route d'un contrôleur protégé.
- `@Roles("admin")` et `@Scopes("reports:read")` pour l'autorisation.
- `@CurrentUser()` pour injecter le principal authentifié.
- `@Authenticate({strategies: ["jwt"], optional: true})` pour l'anonymat.
- `WWW-Authenticate` et les codes stables `UNAUTHENTICATED` / `FORBIDDEN`.

## Tests

```bash
bun run test
```

Les tests configurent `AuthManager` et la stratégie JWT en mémoire : aucun
serveur ni fournisseur externe n'est nécessaire. Ils couvrent public, `401`,
principal valide, rôles, scopes, optionnel et token invalide.

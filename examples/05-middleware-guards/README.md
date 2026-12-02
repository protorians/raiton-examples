# 05 — Middleware & guards

Intercepter les requêtes, partager un état dans `context.state`, protéger un
contrôleur avec un middleware et une route avec un guard nommé.

## Lancer

```bash
bun run dev:middleware
```

Serveur : **http://localhost:5715**, préfixe `/api`.

## Routes

| Méthode | Chemin | Protection |
| --- | --- | --- |
| `GET` | `/api/public` | Aucune (middleware global uniquement) |
| `GET` | `/api/admin/profile` | `Authorization: Bearer …` |
| `GET` | `/api/admin/dashboard` | Token + rôle `admin` |

```bash
# Route publique, avec en-têtes x-request-id / x-response-time
curl -i http://localhost:5715/api/public

# Sans token → 401 UNAUTHORIZED
curl -i http://localhost:5715/api/admin/profile

# Membre → 200, mais dashboard → 403
curl -H 'authorization: Bearer demo' http://localhost:5715/api/admin/profile
curl -i -H 'authorization: Bearer demo' http://localhost:5715/api/admin/dashboard

# Administrateur → 200
curl -H 'authorization: Bearer demo' \
     -H 'x-user-role: admin' \
     http://localhost:5715/api/admin/dashboard
```

> Le token et le rôle sont **fictifs** : cet exemple isole le mécanisme de
> middleware. Pour une vraie authentification, voir
> [`06-auth-jwt`](../06-auth-jwt).

## Ce que montre l'exemple

- `app.use(requestContext)` : middleware global qui écrit dans
  `context.state` puis ajoute des en-têtes après `await next()`.
- `@Middleware(demoAuth)` sur un contrôleur : la protection s'applique à toutes
  ses routes.
- `@createGuardDecoration({name, handler})` sur une méthode : le handler renvoie
  `true` pour autoriser. Un refus lève une `HttpException` (`403 FORBIDDEN`) pour
  arrêter la chaîne et ne pas exécuter le handler de route.
- `context.state` pour transporter l'utilisateur résolu entre middleware,
  guard et handler.
- `registerGlobalMiddleware(app)` partagé entre `main.ts` et les tests.

## Tests

```bash
bun run test
```

Les tests couvrent le parcours public, l'absence de token (`401`), le membre
authentifié (`200`), puis le guard administrateur (`403` / `200`).

# 33 — Gateway

[English](./README.md) | **Français**

Passerelle de microservices sécurisée avec **`@raiton/gateway`** : le Bolt est
monté par l'Artifact Bridge Raiton depuis `package.json#raiton.artifacts`, puis
relié à un registre en mémoire, un routage edge, des politiques
deny-overrides, l'identité de service, un audit fail-closed et la simulation
de routes.

- Package : `@raiton/gateway` `^0.1.0-beta.1`
- Framework : `raiton` `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5735`, préfixe global `/api`

L'exemple n'ouvre aucune connexion réseau et n'utilise aucune base de données :
les appels amont passent par un `GatewayTransport` mémoire déterministe, et les
noms d'hôtes sont résolus par un faux `resolveHost`.

## Lancer

```bash
# Depuis ce dossier (examples/33-gateway)
bun install
cp .env.example .env     # GATEWAY_TOKEN_SECRET doit contenir au moins 32 caractères
bun run dev
# http://localhost:5735/api/gateway-demo/overview
```

Depuis la racine du dépôt, utilisez le wrapper `dev:gateway` :

```bash
bun run dev:gateway
```

`GATEWAY_TOKEN_SECRET` est requis lorsque `identity`, `edge` ou `service` est
actif. La valeur de `.env.example` est un simple exemple de développement ; ne
committez jamais un vrai secret.

## Jeu de données de démonstration

La première requête sur une route `/api/gateway-demo/*` initialise l'adaptateur
mémoire une seule fois par kernel. Les requêtes concurrentes partagent la même
promesse d'initialisation ; aucun service, route ou politique en double n'est
créé.

| Entité | Valeur |
| --- | --- |
| Service | `orders`, contrat `1.0.0`, endpoint `http://orders.internal`, capacité `orders:read` |
| Identité de service | Credential haché actif créé une fois pour `orders` ; le credential en clair est immédiatement abandonné |
| Consommateurs | `consumer-1` (Demo storefront) et `consumer-2` (Demo limited client) |
| Politique | `orders-read` — effet `allow`, appelant `consumer-1`, scope requis `orders:read`, méthode `GET`, retire `x-internal-token`, injecte `x-gateway-demo: orders` |
| Route | `orders-edge` — mode `edge`, `GET /orders/*`, réécriture `replacePrefix: "/v1"`, plage de contrat `^1.0.0` |
| Révision | Révision `1`, publiée et immuable, checksum calculé par le Bolt |

Le contexte de requête hôte est `GATEWAY_TOKEN_SECRET` issu de l'environnement.
L'endpoint overview n'expose que des métadonnées (service, identifiant d'identité
/ key id / préfixe, consommateurs, politique, route, checksum de révision),
jamais un secret ni un credential.

## Principaux acteurs de démonstration

`authenticate` associe des jetons bearer factices explicites à des principals.
Ces jetons sont des valeurs de démonstration publiques, pas des credentials.

| Jeton Bearer | Principal | Scopes | Résultat edge sur `GET /orders/42` |
| --- | --- | --- | --- |
| `demo-consumer` | `consumer-1` | `orders:read` | `200` via l'amont `orders` |
| `demo-readonly` | `consumer-1` | aucun | `403 GATEWAY_TOKEN_SCOPE` |
| `demo-outsider` | `consumer-2` | `orders:read` | `403 GATEWAY_POLICY_DENIED` |
| `demo-admin` | `demo-admin` | `gateway:admin` | Plan de contrôle uniquement (pas un appelant consommateur) |

Un jeton absent ou inconnu est refusé avec `401 GATEWAY_CREDENTIAL_INVALID` ; un
chemin ou une méthode inconnus sont refusés avec `404 GATEWAY_ROUTE_NOT_FOUND`.
Chaque décision, autorisée ou refusée, est écrite dans le journal d'audit avant
la réponse.

## Routes

### Surface hôte (`source/controllers/gateway-demo.controller.ts`)

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/gateway-demo/overview` | Rapport de santé, capacités, entités initialisées, principals de démo, derniers appels amont et spans |
| `POST` | `/api/gateway-demo/edge` | Exécute une requête edge via `kernel.edge.handle` (corps : `{method?, path?, host?, token?, headers?}`) |
| `POST` | `/api/gateway-demo/simulate` | Simule routage et autorisation sans toucher l'amont (corps : `{mode?, path?, method?, host?, caller?, scopes?}`) |
| `POST` | `/api/gateway-demo/token` | Émet et vérifie un jeton de service signé court (corps : `{audience?, scopes?}`) |
| `GET` | `/api/gateway-demo/audit` | Décisions récentes de la passerelle, les plus récentes d'abord, fusionnées depuis les enregistrements d'audit et les journaux de décision |

### Plan de contrôle du Bolt (monté depuis `@raiton/gateway/source/artifacts.ts`)

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/gateway/health` | Rapport de santé du kernel (public, sans scope admin) |
| `GET` | `/api/gateway/services` | Registre des services |
| `GET` | `/api/gateway/routes` | Routes edge et service |
| `GET` | `/api/gateway/policies` | Politiques d'autorisation |
| `GET` | `/api/gateway/revisions` | Révisions de configuration publiées |
| `GET` | `/api/gateway/audit` | Enregistrements d'audit |
| `POST` | `/api/gateway/simulate` | Simulation de route via le handler CQRS |

Toute route du plan de contrôle sauf `/health` est fail-closed : envoyez
`x-raiton-scopes: gateway:admin` et `x-actor-id: demo-admin`, sinon la réponse
est `403 GATEWAY_CONTROL_PLANE_UNAUTHORIZED`.

```bash
curl http://localhost:5735/api/gateway/health

curl -H 'x-raiton-scopes: gateway:admin' -H 'x-actor-id: demo-admin' \
  http://localhost:5735/api/gateway/services

curl -X POST http://localhost:5735/api/gateway-demo/edge \
  -H 'content-type: application/json' \
  -d '{"token":"demo-consumer","path":"/orders/42"}'

curl -X POST http://localhost:5735/api/gateway-demo/edge \
  -H 'content-type: application/json' \
  -d '{"token":"demo-readonly","path":"/orders/42"}'
```

`POST /api/gateway-demo/edge` renvoie `{allowed: true, status, headers, body}` en
cas de succès et `{allowed: false, code, status, details}` en cas de refus de la
passerelle. Le contrôleur hôte pilote `kernel.edge.handle` avec un chemin
explicite commençant à `/orders` ; le contrôleur proxy edge publié en
`0.1.0-beta.1` dérive son chemin amont de `req.url`, qui contient aussi le
préfixe de montage `/api/edge`.

## Câblage

| Fichier | Rôle |
| --- | --- |
| `source/gateway/demo.ts` | Hooks de démo (`authorizeControlPlane`, `authenticate`, `recordSpan`), `GatewayTransport` mémoire, faux `resolveHost`, initialisation idempotente |
| `source/controllers/gateway-demo.controller.ts` | Contrôleur conventionnel exposant overview, edge, simulate, token et audit |
| `source/main.ts` | Démarre l'application ; n'enregistre à la main ni plugin ni contrôleur de la passerelle |
| `raiton.config.ts` | Port, préfixe global, allowlist du bridge de package, `gateway.module`, hooks, transport et resolver |
| `package.json` | Déclare la dépendance publiée `@raiton/gateway` |

`raiton.config.ts` restreint la découverte de packages au Bolt :

```ts
artifacts: {
    packages: true,
    packageAllowlist: ["@raiton/gateway"],
},
gateway: {
    module: {
        capabilities: [
            "foundation", "registry", "routing", "identity",
            "policies", "edge", "resilience", "observability",
        ],
        environment: "default",
        role: "all",
        admin: {scope: "gateway:admin"},
        tokens: {secretEnv: "GATEWAY_TOKEN_SECRET"},
        ssrf: {allowPrivate: true, allowLoopback: false, blockMetadata: true},
    },
    hooks: demoGatewayHooks,
    transport: demoGatewayTransport,
    resolveHost: demoResolveHost,
},
```

`@raiton/gateway` déclare `package.json#raiton.artifacts` vers
`./source/artifacts.ts` : l'Artifact Bridge découvre et monte donc
`GatewayPlugin` et ses contrôleurs de plan de contrôle. Le plugin lit
`gateway.module`, `gateway.hooks`, `gateway.transport` et
`gateway.resolveHost` ; le montage est idempotent.

### Hooks et transport

- `authorizeControlPlane` accepte les acteurs dont les scopes incluent
  `gateway:admin`.
- `authenticate` associe les jetons bearer de démonstration aux consommateurs
  ou à l'acteur admin ; un jeton inconnu renvoie `null`, transformé par l'edge
  en `GATEWAY_CREDENTIAL_INVALID`.
- `recordSpan` conserve les 50 derniers spans de requête en mémoire (sans
  en-têtes ni corps).
- `DemoGatewayTransport` répond à `GET /health` et `GET /v1/:id` avec une
  commande JSON déterministe. Il enregistre la méthode, l'URL, les **noms**
  d'en-têtes uniquement et la présence de `x-raiton-gateway-context` ; les
  valeurs d'en-têtes ne sont jamais stockées ni renvoyées.
- `resolveHost` renvoie `10.0.0.5` pour tout nom d'hôte. `ssrf.allowPrivate`
  vaut `true` dans cet exemple de développement ; loopback et les hôtes de
  métadonnées cloud restent bloqués.

À chaque requête edge autorisée, la passerelle retire les en-têtes de credential
(`authorization`, `cookie`, `x-raiton-service-credential`), retire les en-têtes
d'identité usurpés (`x-user-id`, `x-service-id`, `x-scopes`, `x-tenant-id`),
applique les règles d'en-têtes de la politique, signe un jeton court
`x-raiton-gateway-context` et enregistre une entrée d'audit `allow`. Les refus
sont enregistrés en `deny` avec leur code stable `GATEWAY_*`. Si le stockage
d'audit est indisponible, la requête est refusée en fail-closed.

## Tests

```bash
bun test
```

La suite couvre :

- la découverte du package et le montage du plugin et des contrôleurs via
  `package.json#raiton.artifacts`, sans `app.register` manuel ;
- la santé du plan de contrôle, son autorisation et le refus fail-closed sans
  `gateway:admin` ;
- l'initialisation idempotente du service, de l'identité, des consommateurs, de
  la politique, de la route et de la révision publiée ;
- une requête edge autorisée : réécriture, hygiène des en-têtes, jeton de
  contexte, enregistrement d'audit et span ;
- les requêtes edge refusées : scope absent, refus de politique, credential
  absent ou invalide, route ou méthode inconnue ;
- la simulation de route autorisée, le scope manquant et la route inconnue ;
- l'émission et la vérification d'un jeton de service, y compris le refus
  d'audience et l'absence du secret de signature.

Aucun identifiant réel, appel réseau ou base de données n'est utilisé.

## Notes

- `bun run dev` et `bun test` fonctionnent avec les sources TypeScript publiées
  par le Bolt. `bun raiton build` peut rester bloqué tant que des modules sont
  consommés en TypeScript depuis `node_modules` (voir le README racine).
- L'adaptateur mémoire et les hooks de démonstration sont réservés au
  développement. En production, fournissez un `GatewayAdapter` persistant,
  déléguez `authenticate` et `authorizeControlPlane` à `@raiton/auth`, et
  définissez un `GATEWAY_TOKEN_SECRET` fort.
- Voir le README de `@raiton/gateway` et `docs/security.md` pour le contrat
  complet des hooks, du transport et du fail-closed.

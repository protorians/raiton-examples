# 01 — Hello world

[English](./README.md) | **Français**

Le plus petit projet Raiton utile : une `Application`, un contrôleur découvert
automatiquement et quelques routes déclarées manuellement. Utilisez-le comme
test de fumée de votre chaîne d'outils avant de passer au routing, à la
validation ou à l'injection de dépendances.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5711`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:hello      # depuis la racine du dépôt
# ou
cd examples/01-hello-world && bun run dev
```

Le serveur écoute sur **http://localhost:5711** avec le préfixe `/api`. Ouvrez
<http://localhost:5711/api/docs> en développement pour parcourir la page OpenAPI
générée.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/hello` | Message par défaut, validé par un contrat de sortie |
| `GET` | `/api/hello/:name` | Message personnalisé ; le segment d'URL est passé en chaîne |
| `GET` | `/api/ping` | Route manuelle renvoyant un horodatage |
| `GET` | `/api/health` | Route de santé avec uptime et nom du runtime |
| `GET` | `/api/docs` | Page de documentation OpenAPI (hors production) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production) |

## Contrat HTTP

| Requête | Statut | Corps | Remarques |
| --- | ---: | --- | --- |
| `GET /api/hello` | `200` | `{"message":"Hello from Raiton"}` | `name` est absent, pas `null` |
| `GET /api/hello/` | `200` | identique ci-dessus | Le slash final est accepté |
| `GET /api/hello/Ada` | `200` | `{"message":"Hello, Ada !","name":"Ada"}` | Segment repris tel quel |
| `GET /api/hello/Ada%20Lovelace` | `200` | `{"name":"Ada%20Lovelace",…}` | Les segments ne sont **pas** décodés |
| `GET /api/hello/Ada/extra` | `404` | enveloppe d'erreur, `code: "NOT_FOUND"` | La route ne matche qu'un seul segment |
| `POST /api/hello` | `405` | `code: "METHOD_NOT_ALLOWED"`, `allowed: ["GET"]` | `HEAD` n'est pas servi implicitement non plus |
| `GET /api/ping` | `200` | `{"pong":true,"timestamp":"<ISO-8601>"}` | Query string ignorée |
| `GET /api/health` | `200` | `{"status":"ok","uptimeSeconds":n,"runtime":"bun"}` | L'uptime ne décroît jamais |

Toute erreur du framework utilise la même enveloppe :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "NOT_FOUND",
  "statusCode": 404,
  "message": "Not Found",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/routing/",
  "requestId": "…"
}
```

## Essayer

```bash
curl http://localhost:5711/api/hello
# {"message":"Hello from Raiton"}

curl http://localhost:5711/api/hello/Ada
# {"message":"Hello, Ada !","name":"Ada"}

curl http://localhost:5711/api/hello/user-42
# {"message":"Hello, user-42 !","name":"user-42"}

curl http://localhost:5711/api/ping
# {"pong":true,"timestamp":"2026-..."}

curl http://localhost:5711/api/health
# {"status":"ok","uptimeSeconds":1,"runtime":"bun"}

# Même route, slash final toléré
curl http://localhost:5711/api/hello/
# {"message":"Hello from Raiton"}

# Les segments sont bruts : l'encodage pourcent est conservé
curl http://localhost:5711/api/hello/Ada%20Lovelace
# {"message":"Hello, Ada%20Lovelace !","name":"Ada%20Lovelace"}

# Route inconnue : 404 structuré
curl -i http://localhost:5711/api/nope
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"NOT_FOUND","statusCode":404,…}

# Chemin connu, mauvaise méthode : 405 avec les verbes autorisés
curl -i -X POST http://localhost:5711/api/hello
# HTTP/1.1 405 Method Not Allowed
# {"error":true,…,"code":"METHOD_NOT_ALLOWED",…,"allowed":["GET"]}

# Document OpenAPI (développement uniquement)
curl -s http://localhost:5711/api/docs/json | jq '.paths | keys'
# ["/hello/", "/hello/:name"]
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : construit l'`Application` depuis
  `raiton.config.ts`, enregistre le plugin OpenAPI en développement et confie
  l'application au `ThreadInterface`. Le plugin est sauté si
  `NODE_ENV=production`.
- `source/controllers/hello.controller.ts` — `@Controllable("/hello")` avec
  `@Get`, `@Param` et un contrat `@Output`. Le `GreetingSchema` sert à la fois à
  l'inférence TypeScript, à la validation en développement et à la génération
  OpenAPI. `@ApiTags`, `@ApiOperation` et `@ApiOkResponse` ajoutent des
  métadonnées de documentation sans modifier le routage.
- `source/routes.ts` — routes brutes `app.get(...)` pour les endpoints
  d'infrastructure. Elles montrent qu'un contrôleur est pratique, pas obligatoire,
  et qu'un handler manuel reçoit le contexte brut de la requête.
- `tests/hello.test.ts` — 17 tests d'intégration via `Application.handle`. Ils
  n'ouvrent aucun port : ils sont rapides et déterministes.

## Concepts clés

### Découverte des contrôleurs

Raiton scanne `source/` à la recherche de fichiers dont le suffixe correspond à
un artefact connu (`.controller.ts`, `.service.ts`, `.repository.ts`, `.dto.ts`,
`.mcp.ts`, …). Ajouter un fichier `*.controller.ts` suffit : aucun montage manuel
n'est nécessaire.

### Contrats de sortie

`@Output(GreetingSchema)` n'est pas que de la documentation. En développement,
Raiton valide la valeur retournée et signale `OUTPUT_VALIDATION_ERROR` dès que le
handler s'écarte de son schéma.

### Segments de chemin bruts

`@Param("name")` renvoie le segment exactement tel que matché par le routeur.
Raiton ne le décode pas : `/hello/Ada%20Lovelace` produit la chaîne littérale
`Ada%20Lovelace`. Décodez explicitement lorsque la valeur représente une donnée
utilisateur.

### Un paramètre, un segment

`/hello/:name` matche exactement un segment non vide. `/hello/Ada/extra` ne
correspond pas et tombe dans le handler `404` du framework.

### Routage par méthode

Un chemin peut exister pour un verbe et pas pour un autre. `POST /api/hello`
répond `405` avec un tableau `allowed` et un `hint` ; `HEAD` n'est pas dérivé
automatiquement de `GET`, il répond donc aussi `405` ici.

### Enveloppe d'erreur

Les erreurs du framework (404, 405, validation…) partagent une seule forme JSON :
`error`, `schemaVersion`, `code`, `statusCode`, `message`, `docsUrl` et
`requestId`. Le `code` est stable et destiné aux machines ; `message` est
destiné aux humains.

### Routes manuelles et routes compilées

Les contrôleurs `@Controllable` sont compilés à partir des décorateurs. Les
routes manuelles sont enregistrées directement sur l'`Application`. Les deux
aboutissent dans le même routeur et partagent middleware, gestion d'erreurs et
sortie OpenAPI.

### Métadonnées OpenAPI

Le plugin OpenAPI lit les schémas `@Output` ainsi que `@ApiTags`,
`@ApiOperation` et `@ApiResponse`. Dans cet exemple, le document expose
`/hello/` et `/hello/:name`, un tag `hello`, et un schéma `200` dont la seule
propriété requise est `message`.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Message** — payload exact, absence du `name` optionnel, slash final, query
  string ignorée.
- **Paramètre de chemin** — segment simple, chiffres/tirets, encodage pourcent
  brut, chemins plus profonds rejetés en `404`.
- **Erreurs** — enveloppe `404` complète, `405` avec `allowed` et `hint`, rejet
  explicite de `HEAD`.
- **Routes manuelles** — ensembles de clés exacts, aller-retour ISO du timestamp,
  query string ignorée, uptime monotone.
- **OpenAPI** — plugin absent hors développement, page `text/html`, endpoint
  `json`, chemins documentés, tag, résumé et schéma de sortie.

## Commandes utiles

```bash
bun raiton routes         # liste les routes compilées
bun raiton inspect --json # inspecte les artefacts et métadonnées
bun raiton doctor         # vérifie la configuration du projet
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `404` sur toutes les routes | Mauvais préfixe : les routes vivent sous `/api` |
| `405` sur une route qui marche dans le navigateur | Un verbe non-`GET` (ou `HEAD`) a frappé un chemin `GET` uniquement |
| `OUTPUT_VALIDATION_ERROR` | Le handler renvoie une valeur incompatible avec `GreetingSchema` |
| `%20` conservé dans la réponse | Attendu : les segments de chemin ne sont pas décodés |
| Page de docs désactivée | `NODE_ENV=production` ; le plugin OpenAPI n'est monté qu'hors production |

## Étapes suivantes

- [`02-routing`](../02-routing) — paramètres, query string, corps et codes HTTP.
- [`03-dependency-injection`](../03-dependency-injection) — services, durées de
  vie et hooks de cycle de vie.

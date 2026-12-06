# 02 — Routing

[English](./README.md) | **Français**

Tour d'horizon du routeur Raiton : paramètres d'URL, query string, corps de
requête, verbes HTTP, codes de statut, priorité des routes statiques et routes
manuelles.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5712`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:routing    # depuis la racine du dépôt
# ou
cd examples/02-routing && bun run dev
```

Le serveur écoute sur **http://localhost:5712** avec le préfixe `/api`.

## Routes

| Méthode | Chemin | Handler | Description |
| --- | --- | --- | --- |
| `GET` | `/api/catalog` | `CatalogController.list` | Liste paginée avec `page`, `limit`, `category`, `inStock` |
| `GET` | `/api/catalog/:id` | `getOne` | Un article ou `404 ARTICLE_NOT_FOUND` |
| `GET` | `/api/catalog/search` | `search` | Recherche par sous-chaîne sur titre/catégorie (`q`, `inStock`) |
| `GET` | `/api/catalog/stats` | `stats` | Compteurs agrégés, dont `byCategory` |
| `POST` | `/api/catalog` | `create` | Ajout d'un article, `201` |
| `PUT` | `/api/catalog/:id` | `replace` | Remplacement complet, tous les champs requis |
| `PATCH` | `/api/catalog/:id` | `update` | Mise à jour partielle, seules les clés envoyées sont écrites |
| `DELETE` | `/api/catalog/:id` | `remove` | `204`, sans corps |
| `POST` | `/api/catalog/:id/restock` | `restock` | Transition métier, `409` si déjà en stock |
| `GET` | `/api/time` | route manuelle | Horodatage ISO `{now}` |
| `GET` | `/api/echo/:id` | route manuelle | `params` + `req.query` bruts |
| `GET` | `/api/echo/:id/:section` | route manuelle | Deux paramètres, extraits dans l'ordre du chemin |

## Contrat HTTP

Données initiales : 5 lignes — `1` Clavier mécanique (périphériques, en stock),
`2` Souris ergonomique (périphériques, en stock),
`3` Écran 27 pouces (affichage, en rupture),
`4` Casque audio (audio, en stock), `5` Webcam 4K (vidéo, en stock).

### `GET /api/catalog`

| Requête | `page` | `limit` | `total` | `items` |
| --- | ---: | ---: | ---: | --- |
| sans query string | `1` | `10` | `5` | les 5 lignes |
| `?page=2&limit=2` | `2` | `2` | `5` | ids `3`, `4` |
| `?page=3&limit=2` | `3` | `2` | `5` | id `5` |
| `?page=4&limit=2` | `4` | `2` | `5` | `[]` (page au-delà de la fin) |
| `?page=0&limit=0` | `1` | `10` | `5` | défauts : `0` est falsy après `parseInt` |
| `?page=abc&limit=999` | `1` | `50` | `5` | `limit` plafonné à 50 |
| `?page=-2` | `1` | `10` | `5` | plancher de page à 1 |
| `?limit=2.9` | `1` | `2` | `5` | `parseInt` garde la partie entière |
| `?page=2&page=3` | `3` | `10` | `5` | clé répétée : la dernière valeur gagne |

Règles :

- `page` et `limit` sont parsés défensivement ; une valeur non numérique
  retombe sur le défaut au lieu d'atteindre `NaN`.
- `page` a un plancher de `1` ; `limit` est borné à `1..50`.
- Les filtres s'appliquent **avant** la pagination : `total` ne compte que les
  lignes correspondantes.
- `category` est une correspondance exacte, insensible à la casse, après
  trim (`AUDIO`, `%20audio%20` et `audio` sont équivalents ; `audi` ne matche
  rien).
- `inStock` n'accepte que les littéraux `true` et `false`.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `?inStock=false` | `200` | `{page:1,limit:10,total:1,items:[Écran 27 pouces]}` |
| `?category=p%C3%A9riph%C3%A9riques&inStock=true` | `200` | `{…,total:2,items:[ids 1,2]}` |
| `?category=audi` | `200` | `{…,total:0,items:[]}` |
| `?inStock=yes` | `400` | `errorCode: "INVALID_IN_STOCK_FILTER"`, message `inStock doit valoir true ou false` |

### Routes d'article

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/catalog/4` | `200` | `{"id":"4","title":"Casque audio","category":"audio","inStock":true}` |
| `GET /api/catalog/999` | `404` | `errorCode: "ARTICLE_NOT_FOUND"`, message `Article introuvable : 999` |
| `GET /api/catalog/03` | `404` | les ids sont des chaînes : `03` n'est pas `3` |
| `GET /api/catalog/1%20` | `404` | les segments ne sont **pas** décodés |
| `GET /api/catalog/search` | `200` | la route statique gagne sur `/:id` |

### `GET /api/catalog/search?q=…`

- `q` est trimé et obligatoire : `q=`, `q=%20` ou un `q` absent répondent `400`
  `SEARCH_QUERY_REQUIRED`.
- Le matching est une sous-chaîne insensible à la casse sur `title` et
  `category`.
- `inStock` est validé comme dans `list` (`400 INVALID_IN_STOCK_FILTER`).
- Réponse : `{query, inStock: boolean | null, total, items}`.

```bash
curl 'http://localhost:5712/api/catalog/search?q=%C3%A9cran'
# {"query":"écran","inStock":null,"total":1,"items":[{"id":"3",…}]}
```

### `GET /api/catalog/stats`

```json
{
  "total": 5,
  "inStock": 4,
  "outOfStock": 1,
  "byCategory": {"périphériques": 2, "affichage": 1, "audio": 1, "vidéo": 1}
}
```

### Écritures

| Requête | Statut | Remarques |
| --- | ---: | --- |
| `POST /api/catalog {"title":"Station d’accueil","category":"connectique"}` | `201` | `{"statusCode":201,"data":{"id":"6",…,"inStock":true}}` |
| `POST /api/catalog {"title":"Câble USB-C"}` | `201` | `category` absente devient `"divers"`, id suivant `"7"` |
| `POST /api/catalog {"title":"  Dock  ","category":"   "}` | `201` | titre/catégorie sont trimés |
| `POST /api/catalog {"title":"   "}` ou `{}` | `400` | `errorCode: "TITLE_REQUIRED"` |
| `PUT /api/catalog/1 {"title":"Clavier silencieux","category":"bureautique","inStock":false}` | `200` | remplacement complet, renvoie l'article |
| `PUT /api/catalog/1 {"title":"Sans catégorie"}` | `400` | `errorCode: "INVALID_REPLACEMENT"` |
| `PUT /api/catalog/1 {…,"inStock":"true"}` | `400` | `inStock` doit être un vrai booléen |
| `PUT /api/catalog/999 {…}` | `404` | `ARTICLE_NOT_FOUND` |
| `PATCH /api/catalog/2 {"inStock":false}` | `200` | les autres champs sont préservés |
| `PATCH /api/catalog/999 {"title":"Fantôme"}` | `404` | `ARTICLE_NOT_FOUND` |
| `DELETE /api/catalog/2` | `204` | corps vide ; un second appel est `404` |
| `POST /api/catalog/3/restock` | `200` | `{"id":"3",…,"inStock":true}` |
| `POST /api/catalog/3/restock` (encore) | `409` | `errorCode: "ALREADY_IN_STOCK"`, message `Article déjà en stock : 3` |
| `POST /api/catalog/999/restock` | `404` | `ARTICLE_NOT_FOUND` |

`PATCH` n'écrit une clé que si elle est présente dans le corps
(`!== undefined`), donc un `false` explicite est appliqué. `PUT` est
volontairement plus strict : il exige `title`, `category` et un `inStock`
booléen, ce qui rend les deux verbes sémantiquement différents au lieu d'être
des alias.

### Erreurs du framework

`POST /api/catalog/1` (seul `GET` est enregistré sur ce chemin) répond `405` :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "METHOD_NOT_ALLOWED",
  "statusCode": 405,
  "message": "Method not allowed",
  "allowed": ["GET"],
  "hint": "Use one of: GET.",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/routing/",
  "requestId": "…"
}
```

`allowed` liste les verbes de la **première** route qui matche le chemin
(`POST /api/catalog` existe mais n'est pas rapporté pour `/api/catalog/1`).
`DELETE /api/catalog` et `OPTIONS /api/catalog` répondent aussi `405` avec
`allowed: ["GET"]`. Un chemin inconnu répond `404` avec `code: "NOT_FOUND"` et
les mêmes clés d'enveloppe : `error`, `schemaVersion`, `code`, `statusCode`,
`message`, `docsUrl`, `hint`, `requestId`.

Les erreurs levées avec `HttpException` conservent cette enveloppe et ajoutent
`errorCode` — le code métier stable (`ARTICLE_NOT_FOUND`, `TITLE_REQUIRED`, …).
Le champ `code` du framework le répète.

## Essayer

```bash
curl 'http://localhost:5712/api/catalog?page=2&limit=2'
# {"page":2,"limit":2,"total":5,"items":[{"id":"3",…},{"id":"4",…}]}

curl http://localhost:5712/api/catalog/4
# {"id":"4","title":"Casque audio","category":"audio","inStock":true}

curl http://localhost:5712/api/catalog/stats
# {"total":5,"inStock":4,"outOfStock":1,"byCategory":{…}}

curl -X POST http://localhost:5712/api/catalog \
  -H 'content-type: application/json' \
  -d '{"title":"Station d’accueil","category":"connectique"}'
# {"statusCode":201,"data":{"id":"6",…}}

curl -X PATCH http://localhost:5712/api/catalog/2 \
  -H 'content-type: application/json' \
  -d '{"inStock":false}'

curl -i -X DELETE http://localhost:5712/api/catalog/2
# HTTP/1.1 204 No Content

curl -i -X POST http://localhost:5712/api/catalog/3/restock
# HTTP/1.1 200 OK
curl -i -X POST http://localhost:5712/api/catalog/3/restock
# HTTP/1.1 409 Conflict

curl http://localhost:5712/api/time
# {"now":"2026-…Z"}

curl 'http://localhost:5712/api/echo/42?lang=fr'
# {"id":"42","query":{"lang":"fr"}}

curl 'http://localhost:5712/api/echo/42/audio?lang=fr'
# {"id":"42","section":"audio","query":{"lang":"fr"}}

curl -i -X POST http://localhost:5712/api/catalog/1
# HTTP/1.1 405 Method Not Allowed
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : construit l'`Application` depuis
  `raiton.config.ts` (port `5712`, préfixe `/api`), enregistre le plugin
  OpenAPI hors production et confie l'app à `ThreadInterface`.
- `source/controllers/catalog.controller.ts` — un contrôleur
  `@Controllable("/catalog")` qui porte un catalogue en mémoire. `@Param`,
  `@Query` et `@Body` lisent les entrées ; `readStock` et `find` factorisent
  les règles de validation et de recherche partagées par plusieurs handlers ;
  `restock` illustre une transition métier sur une sous-route.
- `source/routes.ts` — `registerRootRoutes(app)` déclare `/time` et
  `/echo/:id[/:section]` directement sur l'application. Les handlers manuels
  reçoivent le contexte brut (`context.params`, `context.req.query`).
- `tests/routing.test.ts` — 24 tests d'intégration qui appellent
  `Application.handle` avec un `MockReply` ; aucun port n'est ouvert.

## Concepts clés

### Le statique gagne sur le dynamique

`/catalog/search` et `/catalog/stats` sont déclarées à côté de `/:id` et
gagnent toujours : le routeur indexe les segments statiques en premier, donc
`search` n'est jamais lu comme un ID. Les chemins sont sensibles à la casse
(`/catalog/SEARCH` est un `404`).

### Paramètres de chemin bruts

`@Param("id")` renvoie le segment matché sous forme de chaîne, sans conversion
numérique ni décodage. C'est pourquoi `/catalog/03` n'est pas l'article `3`.

### Les query strings sont des chaînes

Les paramètres de query arrivent décodés (`+` et `%20` deviennent des espaces)
mais non typés. `page`/`limit` sont parsés avec `parseInt`, les filtres sont
validés explicitement, et les clés répétées gardent leur dernière valeur.

### Codes de statut sans classe d'enveloppe

Retourner `{statusCode: 201, data}` ou `{statusCode: 204}` suffit à
l'application pour appliquer le vrai statut HTTP. Les échecs métier utilisent
`HttpException(message, status, code)`.

### État par application

Une instance de contrôleur est compilée par application : le catalogue vit en
mémoire et survit aux requêtes de cette app. Les lignes sont clonées depuis la
graine pour que deux applications compilées ne partagent jamais d'objets
mutables. Les tests créent une app neuve par scénario.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Pagination et filtres** — payloads de page exacts, défauts, bornage
  (`page=0`, `limit=2.9`, `limit=999`), page vide au-delà de la fin, clés
  répétées, correspondance exacte de catégorie, filtres combinés, `inStock`
  invalide.
- **Paramètres d'URL** — article exact, ids chaîne (`03`), `%20` brut, chemin
  plus profond en `404`.
- **Routes statiques** — précédence sur `/:id`, query décodée, recherche vide,
  validation avant le handler, objet de stats exact.
- **Écritures** — payloads `201` et ids incrémentaux, trim du titre et
  `TITLE_REQUIRED`, remplacement `PUT` et `INVALID_REPLACEMENT`, préservation
  `PATCH`, suppression `204` → `404`, restock `200` / `409` / `404`.
- **Méthodes et enveloppes** — `405` avec `allowed` et `hint`, jeu de clés
  complet du `404`, payloads des routes manuelles `/time` et `/echo`.

## Commandes utiles

```bash
bun raiton routes         # liste les routes compilées
bun raiton inspect --json # inspecte les artefacts et métadonnées
bun raiton doctor         # vérifie la configuration du projet
```

## Étapes suivantes

- [`03-dependency-injection`](../03-dependency-injection) — services, dépôts,
  durées de vie et hooks de cycle de vie.
- [`04-validation-contracts`](../04-validation-contracts) — validation
  schema-first des entrées et des sorties.

# 29 — Kits métier

[English](./README.md) | **Français**

Kits Raiton : assemblage vertical de modules génériques, plus ses capacités,
ressources, conformité, installation et scaffold. L'exemple expose le registre
de kits en HTTP et traduit chaque échec de kit en code de statut stable.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5729`, préfixe global `/api`

## Lancer

```bash
bun install
bun run dev:kits
# http://localhost:5729/api/kits
```

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/kits` | Kits enregistrés, triés par nom, avec leur état d'installation |
| `GET` | `/api/kits/:name/scaffold` | Trois fichiers générés pour un kit (équivalent `--dry-run`) |
| `POST` | `/api/kits/:name/install` | Installe un kit et résout ses capacités |

```bash
curl http://localhost:5729/api/kits
curl -X POST http://localhost:5729/api/kits/commerce/install \
  -H 'content-type: application/json' \
  -d '{"capabilities":{"catalog":true,"checkout":true}}'
```

## Contrat HTTP

### `GET /api/kits`

`200` avec `{kits: [...]}`, trié par `name`. Chaque entrée possède exactement
ces clés :

| Champ | Type | Notes |
| --- | --- | --- |
| `name` | `string` | Clé du registre |
| `version` | `string?` | Version déclarée |
| `description` | `string?` | Description déclarée |
| `requires` | `string[]` | Modules génériques assemblés ; toujours un tableau |
| `compliance` | `string[]` | Ex. `["PCI-DSS"]` |
| `capabilities` | `KitCapability[]` | `{name, requires?, default?, description?}` |
| `resources` | `KitResource[]` | `{name, kind}`, `kind` ∈ `entity`, `workflow`, … |
| `status` | `"registered" \| "installed" \| "failed"` | État local d'installation |
| `installed` | `boolean` | `status === "installed"` |

Un kit peut être enregistré sans jamais être installé : le registre est global,
l'état d'installation appartient au service.

### `GET /api/kits/:name/scaffold`

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/kits/commerce/scaffold` | `200` | `{"kit":"commerce","files":[…]}` |
| `GET /api/kits/unknown/scaffold` | `404` | `errorCode: "KIT_NOT_FOUND"` |

`files` contient toujours trois entrées, dans cet ordre :

```json
[
  {"path": "source/commerce/commerce.kit.ts", "content": "import {defineKit} …"},
  {"path": "source/commerce/README.md", "content": "# commerce …"},
  {"path": "source/commerce/resources/.gitkeep", "content": ""}
]
```

Le scaffold est pur : rien n'est écrit sur disque, l'aperçu est donc sans effet
de bord. Le répertoire est la forme kebab-case du nom (`"Billing Center"` →
`source/billing-center/…`) et les lignes `version`/`description` sont omises
quand le kit ne les déclare pas.

### `POST /api/kits/:name/install`

Corps : `{"capabilities"?: string[] | Record<string, boolean>}`. Un corps vide
est accepté et signifie « utiliser les valeurs par défaut déclarées ».

| Requête | Statut | Corps | Notes |
| --- | ---: | --- | --- |
| `{"capabilities":{"catalog":true,"checkout":true}}` | `200` | `state.capabilities = ["catalog","checkout"]` | Sélection objet explicite |
| `{}` | `200` | `state.capabilities = ["catalog","checkout"]` | `subscriptions` est `default: false` |
| `{"capabilities":["subscriptions"]}` | `200` | `state.capabilities = ["subscriptions"]` | Une sélection tableau n'active **que** ce qui est listé |
| `{"capabilities":{"catalog":false}}` | `200` | `state.capabilities = ["checkout"]` | La sélection objet conserve les autres défauts |
| `{"capabilities":["teleport"]}` | `400` | `errorCode: "KIT_INVALID"` | Capacité non déclarée par le kit |
| nom de kit inconnu | `404` | `errorCode: "KIT_NOT_FOUND"` | Aussi pour `/scaffold` |
| `setup()` lève | `500` | `errorCode: "KIT_INSTALL_FAILED"` | L'état en échec reste visible dans `GET /api/kits` |
| `{"capabilities":{"checkout":true,"catalog":false}}` | `200` | `state.capabilities = ["checkout"]` | `requires` est déclaratif, non appliqué |

Le corps de succès est `{"state": KitState}` :

```json
{
  "state": {
    "name": "commerce",
    "status": "installed",
    "definition": {"name": "commerce", "version": "0.1.0", "…": "…"},
    "capabilities": ["catalog", "checkout"]
  }
}
```

`definition.setup` étant une fonction, elle n'apparaît jamais dans le JSON. Un
état en échec porte en plus `error` (le message levé).

## Résolution des capacités

`resolveKitCapabilities(kit, selection)` est l'unique source de vérité :

| Sélection | Capacités activées |
| --- | --- |
| absente | Toutes les capacités déclarées `default: true` |
| `["a", "b"]` | Exactement `a` et `b` ; les défauts sont ignorés ; un nom non déclaré lève `KIT_INVALID` |
| `{a: true}` | Pour chaque capacité déclarée : `selection[name] ?? capability.default === true` ; les clés inconnues sont ignorées |
| valeur `undefined` dans l'objet | `undefined ?? default` → le défaut s'applique |

Le `requires` déclaré (sur les capacités **et** sur le kit) est documentaire : il
n'active aucune dépendance et ne refuse aucune sélection incohérente. À vérifier
dans `setup()` si le domaine l'exige.

## Enveloppe d'erreur

Chaque `HttpException` levée par le contrôleur est rendue par le routeur :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "KIT_NOT_FOUND",
  "errorCode": "KIT_NOT_FOUND",
  "statusCode": 404,
  "message": "Kit inconnu : unknown",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/kits/",
  "hint": "…",
  "requestId": "…"
}
```

`code` et `errorCode` portent la même chaîne stable ; `message` est le message
humain en français. Un 404 du framework (route inconnue) utilise la même
enveloppe avec `code: "NOT_FOUND"`.

## Essayer

```bash
curl -s http://localhost:5729/api/kits | jq '.kits[] | {name, status, installed}'
# {"name":"commerce","status":"registered","installed":false}
# {"name":"helpdesk","status":"registered","installed":false}

curl -s -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{}'
# {"state":{"name":"commerce","status":"installed","capabilities":["catalog","checkout"],…}}

curl -s -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{"capabilities":["subscriptions"]}'
# {"state":{"name":"commerce","status":"installed","capabilities":["subscriptions"],…}}

curl -i -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{"capabilities":["teleport"]}'
# HTTP/1.1 400 Bad Request
# {"error":true,…,"code":"KIT_INVALID","statusCode":400,"message":"Kit \"commerce\" does not declare capability \"teleport\"",…}

curl -i -X POST http://localhost:5729/api/kits/nope/install -H 'content-type: application/json' -d '{}'
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"KIT_NOT_FOUND",…}

curl -s http://localhost:5729/api/kits/helpdesk/scaffold | jq -r '.files[].path'
# source/helpdesk/helpdesk.kit.ts
# source/helpdesk/README.md
# source/helpdesk/resources/.gitkeep
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : construit l'`Application` depuis
  `raiton.config.ts`, importe `source/kits/index.ts` pour enregistrer le kit
  fonctionnel avant le scanner, et monte le plugin OpenAPI hors production.
- `source/kits/commerce.kit.ts` — kit de classe : `@Kit()` avec `requires`, des
  capacités (`catalog` par défaut, `checkout` exigeant `catalog`,
  `subscriptions` désactivée par défaut), des ressources et
  `compliance: ["PCI-DSS"]`. `setup()` publie un `CatalogDescriptor` sous le
  jeton `commerce:catalog` et lit `context.enabledCapabilities`.
- `source/kits/helpdesk.kit.ts` — kit fonctionnel : `defineKit()` fige la
  définition et normalise `capabilities`, `requires`, `resources` et
  `compliance` en tableaux.
- `source/kits/index.ts` — `KitRegistry.register(helpdeskKit)` : `@Kit()`
  s'enregistre à l'import, `defineKit()` non.
- `source/kits/kit.service.ts` — seul point de contact avec
  `installKit()`/`scaffoldKit()`. Il tient un `Map<string, KitState>`, le fusionne
  dans `list()`, traduit `KitError("KIT_INVALID")` en `400` et un état `failed`
  en `500 KIT_INSTALL_FAILED`, et factorise le `404 KIT_NOT_FOUND`.
- `source/controllers/kits.controller.ts` — trois routes fines ; le contrôleur
  ne résout jamais les capacités lui-même.
- `tests/kits.test.ts` — 18 tests d'intégration et unitaires : métadonnées,
  ordre du registre, matrice de résolution, machine d'état d'installation,
  forme du scaffold et les quatre codes HTTP.

## Concepts clés

### Classe `@Kit()` ou `defineKit()`

`@Kit()` rend la classe injectable en singleton, stocke ses métadonnées et
enregistre immédiatement `kitFromConstruct(Classe)`. `defineKit()` valide et fige
un objet simple. Les deux produisent le même `KitDefinition` ; seule la forme
classe peut exécuter un `setup()` injecté.

### L'installation est une machine d'état

`installKit()` ne lève jamais pour un `setup()` cassé : il retourne
`{status: "failed", error}`. Il publie `services.set(kit.name, kit)` **après** un
`setup()` réussi, donc un kit en échec n'écrase jamais le jeton. Le service
décide de la traduction HTTP — `500` ici, avec l'état conservé dans `list()`.

### Jetons de service

Un kit publie sous `<kit>:<fonctionnalité>` (ici `commerce:catalog`) et reste
accessible sous son nom nu (`commerce`). `installKit()` accepte tout localisateur
exposant `get`/`set`/`has` : une `Map` suffit en test, sans conteneur.

### Le scaffold est pur

`scaffoldKit(name | definition)` retourne du contenu et ne touche jamais au
système de fichiers. C'est ce qui rend `raiton kit new … --dry-run` et l'endpoint
HTTP sûrs.

## Tests

```bash
bun run test
```

- **Déclaration** — métadonnées, noms et genres de ressources, ordre du registre,
  définition figée.
- **Capacités** — défauts, sélection tableau, sélection objet, clés inconnues
  ignorées, `KIT_INVALID` pour un nom non déclaré, déclarations dupliquée et vide.
- **Installation** — services publiés, état `failed` sans publication, transition
  `registered → installed`.
- **Scaffold** — liste et contenu exacts des fichiers, répertoire kebab-case,
  lignes optionnelles omises.
- **HTTP** — forme de la liste, installations par défaut/tableau/objet, `400`,
  `404`, `500`.

## Commandes utiles

```bash
bun run test
bun raiton kit new commerce --dry-run
bun raiton inspect --json
```

Voir aussi : [`30-hooks`](../30-hooks) pour les phases de hooks qui enveloppent
ces handlers.

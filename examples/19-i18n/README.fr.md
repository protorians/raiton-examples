# 19 — Internationalisation

[English](./README.md) | **Français**

Une internationalisation typée et versionnée avec **`@raiton/i18n`** : pluriels
ICU, chaîne de fallback réelle, négociation `Accept-Language`, surcharges par
tenant, formatage localisé des valeurs et publication de catalogues.

- Module : `@raiton/i18n` `0.0.1`
- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5743`, préfixe global `/api`

## Lancer

```bash
bun install              # depuis la racine du dépôt
bun run dev:i18n         # depuis la racine du dépôt
# ou
cd examples/19-i18n && bun run dev
```

Le serveur écoute sur **http://localhost:5743** avec le préfixe `/api`. Ouvre
<http://localhost:5743/api/docs> en développement pour parcourir la page
OpenAPI.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/i18n/translate` | Traduire une clé avec variables, en renvoyant la trace |
| `GET` | `/api/i18n/messages/:key` | Résoudre une clé (`?locale=`, `?count=`), mode strict |
| `GET` | `/api/i18n/locales` | Locales enregistrées, chaînes de fallback et catalogues |
| `POST` | `/api/i18n/validate` | Valider un template ICU avant publication |
| `POST` | `/api/i18n/overrides` | Déclarer une surcharge tenant et prouver son isolation |
| `GET` | `/api/i18n/negotiate` | Négocier une locale depuis `Accept-Language` |
| `POST` | `/api/i18n/format` | Formater un nombre, une date ou une devise via `Intl` |
| `POST` | `/api/i18n/publish` | Publier un catalogue versionné de messages |
| `GET` | `/api/i18n/health` | Santé du noyau, mode et capacités |
| `GET` | `/api/docs` | Page OpenAPI (hors production uniquement) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production uniquement) |

Les deux catalogues sont semés au premier usage par `ensureCatalog()` : `fr` et
`en`, version `1.0.0`, namespace `app`. Clés : `welcome`, `inbox` (pluriel
ICU), `price` (nombre en EUR) et, en français uniquement, `beta` — c'est ce qui
rend le fallback `en → fr` observable.

## Contrat HTTP

### `POST /api/i18n/translate`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"key":"inbox","locale":"en","count":3}` | `200` | `{"key":"inbox","locale":"en","value":"You have 3 messages.","fallbackUsed":false,"chain":["en","fr"],"source":"translation","missing":[]}` | Valeurs par défaut : clé `inbox`, locale `en`, count `3` |
| `{"key":"beta","locale":"en"}` | `200` | `{"value":"Fonctionnalité en avant-première","locale":"fr","fallbackUsed":true,"chain":["en","fr"],"source":"translation",…}` | `beta` n'existe qu'en français ; la locale résolue est `fr` |

### `GET /api/i18n/messages/:key`

| Requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `/api/i18n/messages/welcome?locale=en` | `200` | `{"key":"welcome","locale":"en","value":"Welcome","source":"translation","fallbackUsed":false,"chain":["en","fr"],"missing":[]}` | Locale par défaut `fr` |
| `/api/i18n/messages/inbox?locale=fr&count=1` | `200` | `value: "Vous avez 1 message."` | Branche `one` du pluriel |
| `/api/i18n/messages/inbox?locale=en&count=0` | `200` | `value: "You have 0 messages."` | Branche `other` pour zéro |
| `/api/i18n/messages/inbox?locale=fr` | `422` | `{"code":"I18N_VARIABLE_MISSING",…}` | Mode strict : une variable ICU absente est une erreur |
| `/api/i18n/messages/inbox?locale=fr&count=abc` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | `count` doit être fini |
| `/api/i18n/messages/nope?locale=en` | `404` | `{"code":"I18N_MESSAGE_NOT_FOUND",…}` | `missing: "error"` en mode strict |

### `GET /api/i18n/locales`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"count":2,"locales":[{"code":"en","enabled":true,"direction":"ltr","fallback":["fr"],"chain":["en","fr"]},…],"catalogs":[{"namespace":"app","locale":"fr","version":"1.0.0","status":"active","messages":4},…]}` |

### `POST /api/i18n/validate`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"message":"Vous avez {count, plural, one {# message} other {# messages}}."}` | `200` | `{"valid":true,"variables":["count"],"formats":["plural"]}` | Analyse pure, rien n'est stocké |
| `{"message":"Bonjour {name"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | ICU mal formé |
| `{"message":"  "}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Template vide |

### `POST /api/i18n/overrides`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"tenantId":"acme","key":"welcome","locale":"fr","value":"Bienvenue chez Acme"}` | `200` | `{"override":{"tenantId":"acme","key":"welcome","locale":"fr","version":"1.0.0",…},"tenantValue":"Bienvenue chez Acme","catalogValue":"Bienvenue","isolated":true}` | Même clé rendue avec et sans le tenant |
| `{"tenantId":"acme","key":"welcome","locale":"fr","value":"   "}` | `422` | `{"code":"I18N_OVERRIDE_INVALID",…}` | Valeur blanche |

### `GET /api/i18n/negotiate`

| Query | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `acceptLanguage=en-US,en;q=0.9` | `200` | `{"locale":"en","matched":true,"source":"header","reason":"language:en","chain":["en","fr"],…}` | Le sous-tag de région retombe sur la langue |
| `acceptLanguage=de-DE,fr;q=0.4,en;q=0.9` | `200` | `{"locale":"en","requested":["de-DE","en","fr"],"reason":"exact",…}` | Les entrées de l'en-tête sont triées par q-value décroissante avant le matching |
| `acceptLanguage=fr&preferred=en` | `200` | `{"locale":"en","source":"preference","reason":"exact",…}` | `preferred` (séparé par des virgules) l'emporte sur l'en-tête |
| `acceptLanguage=de-DE` | `200` | `{"locale":"fr","matched":false,"source":"default","reason":"unsupported",…}` | Aucune correspondance : locale par défaut, sans erreur |

### `POST /api/i18n/format`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"value":1234.5,"locale":"fr"}` | `200` | `{"kind":"number","locale":"fr","value":"1 234,5","format":"decimal"}` | Kind par défaut `number`, locale par défaut `fr` |
| `{"value":1234.5,"locale":"en"}` | `200` | `value: "1,234.5"` | |
| `{"value":0.256,"locale":"en","format":"percent"}` | `200` | `{"value":"26%","format":"percent",…}` | `format` choisit le style |
| `{"kind":"currency","value":1234.5,"locale":"fr"}` | `200` | `{"value":"1 234,50 €","format":"EUR",…}` | Devise par défaut EUR |
| `{"kind":"currency","value":1234.5,"locale":"en","format":"usd"}` | `200` | `{"value":"$1,234.50","format":"USD",…}` | Code explicite, normalisé en majuscules |
| `{"kind":"date","value":"2026-01-15T12:00:00.000Z","locale":"fr","format":"short"}` | `200` | `{"value":"15/01/2026","format":"short",…}` | Entrée ISO, sortie localisée |
| `{"kind":"relative","value":1}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Kinds : `number`, `date`, `currency` |
| `{"value":"abc"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Valeur non analysable |
| `{"locale":"fr"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Valeur absente |

### `POST /api/i18n/publish`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"locale":"fr","version":"1.0.0","messages":[{"key":"extra","value":"Extra"}]}` | `409` | `{"code":"I18N_CATALOG_CONFLICT",…}` | Même version, contenu différent |
| `{"locale":"fr","version":"1.1.0","messages":[{"key":"welcome","value":"Bienvenue à tous"},{"key":"extra","value":"Extra"}]}` | `200` | `{"namespace":"app","locale":"fr","version":"1.1.0","status":"active","messages":2,"translations":2,"created":1,"updated":1,"warnings":0}` | La nouvelle version remplace les traductions actives |
| `{"locale":"de","messages":[{"key":"a","value":"b"}]}` | `422` | `{"code":"I18N_LOCALE_INVALID",…}` | `de` n'est pas dans `supportedLocales` |
| `{"locale":"fr","version":"2.0.0"}` | `422` | `{"code":"I18N_CATALOG_INVALID",…}` | Un catalogue vide n'est jamais publié |

Valeurs par défaut : namespace `app`, locale `fr`, version `1.0.0`. Publier
`1.1.0` change immédiatement ce que renvoie
`GET /api/i18n/messages/welcome?locale=fr`.

### `GET /api/i18n/health`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"adapter":"memory","defaultLocale":"fr","mode":"single","capabilities":[…,"icu",…],"counts":{"locales":2,…}}` |

Les erreurs du module sont mappées une fois dans le contrôleur
(`moduleError`) : le `code` du module est conservé et son `status` devient le
statut HTTP. Enveloppe :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "I18N_MESSAGE_NOT_FOUND",
  "statusCode": 404,
  "message": "…",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Essayer

```bash
curl -X POST http://localhost:5743/api/i18n/translate \
  -H 'content-type: application/json' \
  -d '{"key":"inbox","locale":"en","count":3}'
# {"key":"inbox","locale":"en","value":"You have 3 messages.","fallbackUsed":false,
#  "chain":["en","fr"],"source":"translation","missing":[]}

curl 'http://localhost:5743/api/i18n/messages/inbox?locale=fr&count=1'
# {"key":"inbox","locale":"fr","value":"Vous avez 1 message.",…}

# Mode strict : un pluriel sans sa variable est une erreur, pas un "{count}" littéral
curl -i 'http://localhost:5743/api/i18n/messages/inbox?locale=fr'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"I18N_VARIABLE_MISSING","statusCode":422,…}

curl 'http://localhost:5743/api/i18n/negotiate?acceptLanguage=de-DE,fr;q=0.4,en;q=0.9'
# {"locale":"en","matched":true,"requested":["de-DE","en","fr"],"reason":"exact",…}

curl -X POST http://localhost:5743/api/i18n/format \
  -H 'content-type: application/json' \
  -d '{"kind":"currency","value":1234.5,"locale":"fr"}'
# {"kind":"currency","locale":"fr","value":"1 234,50 €","format":"EUR"}

# Republier une version existante avec un nouveau contenu est un conflit
curl -i -X POST http://localhost:5743/api/i18n/publish \
  -H 'content-type: application/json' \
  -d '{"locale":"fr","version":"1.0.0","messages":[{"key":"extra","value":"Extra"}]}'
# HTTP/1.1 409 Conflict
# {"error":true,…,"code":"I18N_CATALOG_CONFLICT",…}
```

## Ce que montre cet exemple

- `source/main.ts` — le bootstrap : construit l'`Application` depuis
  `raiton.config.ts` (préfixe `/api`, port `5743`) et enregistre le plugin
  OpenAPI hors production.
- `source/controllers/i18n.controller.ts` — la surface HTTP. Il mappe les
  erreurs du module une seule fois (`moduleError`), fournit les valeurs par
  défaut, analyse `?count=`, et laisse toutes les règles de traduction, de
  négociation et de publication au noyau.
- `source/i18n/catalog.ts` — `ensureCatalog()` publie les catalogues `fr` et
  `en` une fois par noyau (`WeakSet`). `beta` n'existe qu'en français à
  dessein, pour rendre visible la chaîne `en → fr`.
- `tests/i18n.test.ts` — 22 tests d'intégration via `Application.handle` avec
  un noyau neuf par test. Aucun port n'est ouvert.
- `raiton.config.ts` — `i18n.enabled: true`, `defaultLocale: "fr"`,
  `supportedLocales: ["fr","en"]` et `fallback: {fr: [], en: ["fr"]}`. Le mode
  strict et `missing: "error"` sont des valeurs par défaut du module, pas des
  options à activer.
- `example.json` — les métadonnées du catalogue : titre, description,
  fonctionnalités, tags, port et statut.

## Concepts clés

### La chaîne de fallback est une donnée, et elle est exposée

`fallback: {en: ["fr"]}` produit la chaîne `["en","fr"]`. `translate()` la
parcourt, et la réponse rapporte le chemin (`chain`), la locale qui a réellement
répondu (`locale`), si un fallback a servi (`fallbackUsed`) et l'origine de la
valeur (`source: "translation"`). Le support peut diagnostiquer une traduction
manquante à partir de la seule réponse.

### Le mode strict rend les manques visibles

`strict: true` et `missing: "error"` sont les valeurs par défaut du module :
une clé inconnue donne `404 I18N_MESSAGE_NOT_FOUND`, et un pluriel rendu sans
`count` donne `422 I18N_VARIABLE_MISSING`. Aucun des deux ne renvoie
silencieusement la clé ou `{count}`.

### La négociation est ordonnée et explicable

`negotiate()` trie les entrées de l'en-tête par q-value décroissante, essaie
chaque tag demandé (`en-US` → langue `en`), puis `preferred` fourni par
l'appelant, puis la locale par défaut. La réponse dit quelle étape a décidé :
`source: "preference"`, `"header"` ou `"default"`, avec un `reason` comme
`"exact"`, `"language:en"` ou `"unsupported"`.

### Les surcharges sont cloisonnées, pas globales

`overrides.declare()` lie une valeur à `tenantId + namespace + key + locale`.
Rendre la même clé avec et sans le tenant (ce que `POST /overrides` renvoie en
`tenantValue` et `catalogValue`) prouve l'isolation : `isolated: true`.

### Les publications sont versionnées

La version d'un catalogue est un contenu immuable. Republier `1.0.0` avec des
messages différents donne `409 I18N_CATALOG_CONFLICT` ; publie `1.1.0` à la
place. La réponse dit exactement ce qui s'est passé : `created`, `updated`,
`translations` et `warnings`.

### Le formatage est un seul pipeline

`translations.format()` utilise la même machinerie `Intl` que `{amount,
number, …}` dans les messages ICU, donc une valeur formatée seule et une valeur
interpolée ne peuvent jamais diverger.

## Tests

```bash
bun run test
```

- **Traduction** — pluriel ICU en `en`, fallback `en → fr` avec chaîne et
  `fallbackUsed`.
- **Négociation** — ordre des q-values, tags non supportés ignorés, préférence
  au-dessus de l'en-tête, retombée par défaut avec `matched: false`.
- **Messages unitaires** — provenance, pluriels singulier et zéro via
  `?count=`, `422` variable manquante, `422` count non numérique, `404` clé
  inconnue.
- **Formatage** — nombres `fr`/`en`, pourcentage, EUR/USD, date courte `fr`,
  `422` kind inconnu, valeur non numérique et valeur absente.
- **Publication** — conflit `409`, succès `1.1.0` avec compteurs et
  retraduction, `422` locale non supportée, `422` catalogue vide.
- **Surcharges** — valeur tenant isolée, `422` valeur blanche.
- **Inventaire et santé** — locales avec chaînes, validation ICU, santé.

## Commandes utiles

```bash
bun raiton i18n doctor
bun raiton i18n scan --json
bun raiton inspect --json
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `404 I18N_MESSAGE_NOT_FOUND` | La clé est absente des catalogues et le mode strict interdit de la renvoyer |
| `422 I18N_VARIABLE_MISSING` | Le message utilise `{count, plural, …}` mais aucun `count` n'a été fourni |
| `422 I18N_MESSAGE_INVALID` sur `?count=` | Le paramètre de requête n'est pas un nombre fini |
| `409 I18N_CATALOG_CONFLICT` | Même version, messages différents ; incrémente la version |
| `422 I18N_LOCALE_INVALID` | La locale n'est pas listée dans `supportedLocales` |
| `422 I18N_CATALOG_INVALID` | `messages` est vide |
| Les valeurs affichent encore `{amount}` | La variable n'a pas été fournie ; le mode strict la rejette avant le rendu |

## Étapes suivantes

- [`20-knowledge`](../20-knowledge) — réponses localisées avec citations.
- [`18-compliance`](../18-compliance) — consentements et avis de
  confidentialité localisés.

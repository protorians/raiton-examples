# 21 — Notifications

[English](./README.md) | **Français**

Notifications multi-canal avec **`@raiton/notify`** : templates versionnés,
rendu des variables, livraison email/in-app, statut de livraison, préférences et
boîte de réception in-app avec accusés de lecture.

- Framework : `raiton` `6.21.2-beta.46`
- Bolt : `@raiton/notify` `0.1.0-beta.1`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5745`, préfixe global `/api`

## Lancer

```bash
bun install              # depuis la racine du dépôt
bun run dev:notify       # depuis la racine du dépôt
# ou
cd examples/21-notify && bun run dev
```

Le serveur écoute sur **http://localhost:5745** avec le préfixe `/api`. La
capacité `inbound` est volontairement désactivée : elle exigerait un secret
HMAC. L'exemple se concentre sur les templates, la livraison sortante, les
préférences et la boîte de réception.

## Routes

| Méthode | Chemin | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/notify/welcome` | `NotifyController.welcome` | Rend et envoie le template `welcome` |
| `POST` | `/api/notify/preview` | `preview` | Rend sans envoyer ; signale les variables manquantes |
| `GET` | `/api/notify/templates` | `templates` | Liste les templates versionnés et leurs versions |
| `POST` | `/api/notify/preferences` | `preference` | Enregistre une préférence de canal (upsert) |
| `GET` | `/api/notify/inbox` | `inbox` | Boîte in-app d'un utilisateur (`?userId=`) |
| `POST` | `/api/notify/inbox/:id/read` | `markRead` | Marque une notification comme lue |
| `GET` | `/api/notify/health` | `health` | Santé, compteurs et vérifications du kernel |

Chaque route crée le template `welcome` au premier usage (`ensureTemplate`),
sauf `GET /health`, qui ne fait qu'observer le kernel.

## Contrat HTTP

### `POST /api/notify/welcome`

Corps (tous les champs sont optionnels) :

| Champ | Défaut | Remarques |
| --- | --- | --- |
| `name` | `"Ada"` | Trimé ; `""`/espaces retombent sur `"Ada"` |
| `email` | `"ada@example.com"` | Trimé |
| `userId` | `"user-1"` | Trimé, utilisé pour les préférences et la boîte |
| `channels` | `["email", "in-app"]` | Valeurs admises : `email`, `sms`, `push`, `in-app` |

Succès (`200`), charge utile exacte :

```json
{
  "status": "sent",
  "template": "welcome",
  "rendered": "Bonjour Ada, votre compte est prêt. À bientôt !",
  "reason": null,
  "deliveries": [
    {"channel": "email", "status": "sent", "reason": null},
    {"channel": "in-app", "status": "delivered", "reason": null}
  ]
}
```

| Scénario | Statut | `status` | `deliveries` |
| --- | ---: | --- | --- |
| canaux par défaut | `200` | `sent` | email `sent`, in-app `delivered` |
| `channels: ["email"]` uniquement | `200` | `sent` | email seul |
| canal désactivé par préférence | `200` | `sent` | ce canal `skipped`, `reason: "preference-disabled"` |
| tous les canaux demandés désactivés | `200` | `undeliverable` | tous `skipped`, `reason: "no-authorized-channel"` à la racine |
| `channels: []` | `200` | `undeliverable` | `[]` — aucune tentative |
| `channels: ["fax"]` | `422` | — | rejeté avant tout appel au kernel |
| canal inconnu mêlé à des canaux valides | `422` | — | **aucune** notification n'est créée |

Erreur (`422`), rien n'est envoyé et la boîte reste vide :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "errorCode": "NOTIFY_CHANNEL_UNKNOWN",
  "code": "NOTIFY_CHANNEL_UNKNOWN",
  "statusCode": 422,
  "message": "Canal de notification inconnu."
}
```

### `POST /api/notify/preview`

Corps : `{template?, name?}`. Par défaut `welcome` sans variable. C'est le
jumeau non destructif de `welcome` : il n'envoie jamais et laisse les variables
non résolues visibles au lieu d'échouer.

```bash
curl -X POST http://localhost:5745/api/notify/preview \
  -H 'content-type: application/json' -d '{"name":"Grace"}'
```

```json
{
  "template": "welcome",
  "version": "1.0.0",
  "locale": "fr",
  "subject": "Bienvenue Grace",
  "body": "Bonjour Grace, votre compte est prêt. À bientôt !",
  "missing": [],
  "deprecated": false
}
```

| Requête | Statut | Corps |
| --- | ---: | --- |
| `{"name":"Grace"}` | `200` | `missing: []`, sujet et corps entièrement rendus |
| `{}` | `200` | `missing: ["name"]`, `{{name}}` conservé dans le sujet **et** le corps |
| `{"template":"missing"}` | `404` | `errorCode: "NOTIFY_TEMPLATE_NOT_FOUND"` |

### `GET /api/notify/templates`

```json
{
  "count": 1,
  "templates": [{
    "name": "welcome",
    "category": "transactional",
    "channels": ["email", "in-app"],
    "variables": ["name"],
    "currentVersion": "1.0.0",
    "versions": [{"version": "1.0.0", "status": "active", "locale": null}]
  }]
}
```

### `POST /api/notify/preferences`

Corps : `{userId?, channel?, category?, enabled?}`. Défauts : `userId`
`"user-1"`, `channel` `"in-app"`, `category` `"transactional"`, `enabled`
`false`.

| Requête | Statut | Corps / effet |
| --- | ---: | --- |
| `{"channel":"in-app","enabled":false}` | `200` | préférence stockée, in-app passe `skipped` au prochain envoi |
| même `userId`+`channel`+`category` à nouveau | `200` | **même `id`** mis à jour, aucun doublon |
| `{"channel":"fax"}` | `422` | `errorCode: "NOTIFY_PREFERENCE_INVALID"` |

La clé d'upsert est `userId + channel + category` : basculer une préférence dans
les deux sens conserve un seul enregistrement et un seul id :

```json
{"id":"5b43…","userId":"user-1","channel":"email","category":"transactional","enabled":true}
```

### `GET /api/notify/inbox`

Query : `userId` (défaut `"user-1"`).

```json
{
  "unread": 1,
  "count": 1,
  "items": [{
    "id": "2425…",
    "category": "transactional",
    "template": "welcome",
    "status": "sent",
    "read": false,
    "deliveries": [
      {"channel": "email", "status": "sent"},
      {"channel": "in-app", "status": "delivered"}
    ]
  }]
}
```

- Seules les notifications ayant inclus le canal `in-app` apparaissent.
- Un utilisateur sans notification in-app reçoit
  `{"unread":0,"count":0,"items":[]}`.
- Une notification `undeliverable` reste listée **et compte toujours comme non
  lue** : le kernel conserve la notification in-app même quand la livraison est
  ignorée.

### `POST /api/notify/inbox/:id/read`

Corps : `{userId?}` (défaut `"user-1"`).

| Requête | Statut | Corps |
| --- | ---: | --- |
| id existant, propriétaire | `200` | `{"id":"…","read":true,"readAt":"2026-01-01T12:00:00.000Z"}` |
| même id rejoué | `200` | `readAt` identique (écriture unique, idempotent) |
| id inconnu | `404` | `errorCode: "NOTIFY_NOTIFICATION_NOT_FOUND"` |
| autre utilisateur | `403` | `errorCode: "NOTIFY_PERMISSION_DENIED"`, `read` reste `false` |

Après lecture, `GET /inbox` renvoie `unread: 0` alors que `count` reste `1`.

### `GET /api/notify/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "capabilities": ["foundation", "email", "sms", "push", "in-app", "templates", "preferences", "digests"],
  "contractVersion": "1.0.0",
  "migrations": {"applied": 0, "pending": []},
  "counts": {"channels": 4, "providers": 4, "templates": 1, "notifications": 0, "deliveries": 0, "preferences": 0, "digests": 0, "inbound": 0},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`status` agrège les vérifications :

| Vérifications | `status` |
| --- | --- |
| toutes `pass` | `healthy` |
| au moins un `warn`, aucun `fail` | `degraded` |
| au moins un `fail` | `unhealthy` |

Comme `GET /health` ne crée rien, un kernel tout juste démarré répond
`degraded` avec `counts.templates: 0` et un `warn` sur la vérification
`templates`. Dès qu'une autre route a créé le template, le même kernel répond
`healthy`.

### Enveloppe d'erreur du framework

`HttpException` conserve l'enveloppe Raiton : `error`, `schemaVersion`,
`errorCode` (code du module), `code` (même valeur), `statusCode`, `message`,
`docsUrl`, `hint`, `requestId`. Une route inconnue répond `404 NOT_FOUND`, un
verbe incorrect `405 METHOD_NOT_ALLOWED`.

### Codes d'erreur du module exposés par l'exemple

| Code | Statut | Déclencheur |
| --- | ---: | --- |
| `NOTIFY_CHANNEL_UNKNOWN` | 422 | `channels` contient une valeur non supportée |
| `NOTIFY_PREFERENCE_INVALID` | 422 | `channel` hors `email`/`sms`/`push`/`in-app` |
| `NOTIFY_TEMPLATE_NOT_FOUND` | 404 | `preview` sur un template inconnu |
| `NOTIFY_NOTIFICATION_NOT_FOUND` | 404 | lecture d'un id de notification inconnu |
| `NOTIFY_PERMISSION_DENIED` | 403 | lecture par un utilisateur qui ne possède pas la notification |

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `source/main.ts` | Construit l'`Application` depuis `raiton.config.ts` (port `5745`, préfixe `/api`), enregistre le plugin OpenAPI hors production et confie l'app à `ThreadInterface`. `NotifyPlugin` est découvert via `raiton.artifacts`. |
| `source/controllers/notify.controller.ts` | Les sept routes. Convertit les erreurs du module en `HttpException(message, status, code)`, rejette les canaux inconnus avant d'appeler le kernel, normalise les défauts (`name`, `email`, `userId`, `channel`) et remodèle les objets du kernel en JSON stable (sans enveloppe ni internes). |
| `source/notify/templates.ts` | `ensureTemplate(kernel)` crée le template versionné `welcome` une seule fois par kernel (garde `WeakSet`). Déclare la variable typée `name`, les canaux `email`/`in-app` et le sujet/corps en français. |
| `tests/notify.test.ts` | 19 tests d'intégration via `Application.handle` + `MockReply` ; un kernel neuf (`MemoryNotifyAdapter`, horloge figée `2026-01-01T12:00:00Z`) et une app neuve par test. Aucun port n'est ouvert. |
| `example.json` | Métadonnées du catalogue : titre, description, noms d'API, tags, port, statut. |
| `raiton.config.ts` | Configuration du projet (port, préfixe) lue par `main.ts`. |
| `README.md` / `README.fr.md` | Ce contrat, en anglais et en français. |

## Ce que montre l'exemple

- `kernel.notifications.send()` fige les préférences, rend le template et
  enregistre une livraison par canal demandé ; le `status` retourné vaut `sent`,
  `delivered`, `partial`, `failed` ou `undeliverable`.
- Les préférences sont décidées **canal par canal** avant tout appel au
  fournisseur : un canal désactivé produit une livraison `skipped` avec une
  raison explicite plutôt qu'un succès silencieux.
- Les heures calmes sont désactivées pour la démo (`start === end`), ce qui
  permet à l'horloge figée d'envoyer à n'importe quelle heure.
- `preview()` vs `send()` : le premier est tolérant (`missing`, `{{name}}`
  conservé), le second est strict — une variable manquante devient un `422`.
- La boîte de réception est une projection des notifications `in-app`, avec des
  dates de lecture écrites une seule fois.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Livraison** — charge utile exacte (corps rendu, statut par canal), trim et
  défauts du nom, canal inconnu rejeté sans effet de bord, tous les canaux
  désactivés → `undeliverable` avec deux livraisons `skipped`, liste de canaux
  vide → `undeliverable` sans livraison.
- **Prévisualisation** — charge utile exacte (`version`, `locale`, `subject`,
  `body`, `missing`, `deprecated`), variable non résolue conservée dans le sujet
  et le corps, template inconnu `404`.
- **Templates** — listing versionné exact (`variables`, `currentVersion`,
  statut de version).
- **Préférences** — `skipped` au prochain envoi, upsert réutilisant le même id,
  canal invalide `422`.
- **Boîte de réception** — charge utile exacte après envoi, isolation entre
  utilisateurs, lecture décrémentant `unread`, lecture rejouée conservant
  `readAt`, id inconnu `404`, utilisateur étranger `403` sans effet de bord.
- **Santé** — `degraded` avant la création du template, `healthy` avec toutes
  les vérifications `pass` ensuite.

## Commandes utiles

```bash
bun raiton notify doctor
bun raiton notify template list --json
bun raiton routes
```

## Étapes suivantes

- [`22-storage`](../22-storage) — stockage objet, URL présignées et quotas.
- [`24-vault-module`](../24-vault-module) — chiffrement d'enveloppe pour les
  secrets dont un fournisseur de notifications a besoin.

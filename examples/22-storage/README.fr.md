# 22 — Stockage

[English](./README.md) | **Français**

Stockage objet avec **`@raiton/storage`** : bucket privé, uploads validés, URL
présignées bornées, quotas appliqués et surface de santé.

- Framework : `raiton` `6.20.1-beta.42`
- Bolt : `@raiton/storage` `0.1.0-beta.1`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5746`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
RAITON_STORAGE_PRESIGN_SECRET=development-signing-secret-0123456789 bun run dev:storage
# http://localhost:5746/api/storage/health
```

Le provider mémoire garde les octets en mémoire du processus : rien n'est écrit
sur disque. `RAITON_STORAGE_PRESIGN_SECRET` (16 caractères minimum) signe les
jetons présignés.

## Routes

| Méthode | Chemin | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/storage/upload` | `StorageController.upload` | Stocke un objet texte dans le bucket privé `assets` |
| `GET` | `/api/storage/objects` | `objects` | Liste les objets (supprimés compris) |
| `GET` | `/api/storage/objects/:id` | `object` | Lit un objet et, pour les types texte, son contenu |
| `DELETE` | `/api/storage/objects/:id` | `remove` | Supprime un objet (idempotent) |
| `POST` | `/api/storage/presign` | `presign` | Émet un jeton et une URL bornés `put`/`get` |
| `POST` | `/api/storage/presign/verify` | `verifyPresign` | Vérifie un jeton sans le consommer |
| `POST` | `/api/storage/quotas` | `declareQuota` | Déclare un quota de bucket appliqué |
| `GET` | `/api/storage/quotas` | `quotas` | Liste les quotas et l'usage courant |
| `GET` | `/api/storage/health` | `health` | Santé, compteurs et vérifications du kernel |

Toutes les routes déclarent le bucket `assets` une seule fois par kernel
(`ensureBucket`), ce qui évite un conflit `STORAGE_BUCKET_EXISTS` en cas d'appels
répétés.

## Contrat HTTP

### `POST /api/storage/upload`

Corps : `{key?, content?, contentType?}` — défauts `notes/<uuid>.txt`,
`"hello storage"`, `text/plain`.

Succès (`200`) :

```json
{
  "id": "39e9f86a-…",
  "bucket": "assets",
  "key": "docs/exact.txt",
  "size": 5,
  "status": "available",
  "hash": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  "contentType": "text/plain"
}
```

`hash` est le SHA-256 de la charge utile en hexadécimal minuscule
(`sha256("hello") = 2cf24dba…b9824`).

| Scénario | Statut | Résultat |
| --- | ---: | --- |
| objet texte valide | `200` | `status: "available"`, hash des octets |
| corps vide | `200` | clé `notes/<uuid>.txt`, contenu `hello storage` |
| clé `docs/../secret.txt` | `422` | `errorCode: "STORAGE_OBJECT_KEY_INVALID"`, rien n'est stocké |
| `contentType: "image/png"` sur une charge texte | `422` | `errorCode: "STORAGE_CONTENT_TYPE_MISMATCH"`, rien n'est stocké |
| quota dépassé | `429` | `errorCode: "STORAGE_QUOTA_EXCEEDED"` |

Les uploads sont **append-only** : réutiliser une clé crée un second objet avec
son propre id, donc le listing contient deux lignes de même clé (`size`, `hash`
et `id` peuvent différer). La clé n'est pas une clé d'upsert.

### `GET /api/storage/objects/:id`

```json
{
  "id": "39e9f86a-…",
  "bucket": "assets",
  "key": "docs/readme.txt",
  "contentType": "text/plain",
  "size": 12,
  "status": "available",
  "hash": "…",
  "content": "hello raiton"
}
```

| Requête | Statut | Corps |
| --- | ---: | --- |
| objet texte existant | `200` | `content` décodé en UTF-8 |
| `contentType: "application/octet-stream"` | `200` | `content: null` (seuls `text/plain`, `application/json`, `text/markdown` sont décodés) |
| id inconnu | `404` | `errorCode: "STORAGE_OBJECT_NOT_FOUND"` |
| objet supprimé | `404` | `errorCode: "STORAGE_OBJECT_NOT_FOUND"` |

La lecture passe par `uploads.getObject({download: true})`, qui revérifie tenant,
statut et quotas avant de servir les octets.

### `DELETE /api/storage/objects/:id`

```json
{"deleted": true, "key": "docs/obsolete.txt", "status": "deleted", "references": 0, "variants": 0}
```

- L'appel est **idempotent** : une seconde suppression répond `200` avec le même
  corps.
- Après suppression, `GET /objects/:id` répond `404 STORAGE_OBJECT_NOT_FOUND`.
- L'objet reste dans `GET /objects` avec `status: "deleted"` — le listing n'a pas
  de filtre de statut, la trace est donc conservée.
- Un id inconnu répond `404 STORAGE_OBJECT_NOT_FOUND`.

### `POST /api/storage/presign`

Corps : `{key?, operation?, maxSize?, ttlSeconds?}` — défauts `upload.txt`,
`put`, `1024`, `300`.

```json
{
  "id": "6041cd22-…",
  "url": "https://storage.raiton.local/assets/docs/u.txt?token=…&operation=put",
  "token": "eyJ2ZXJzaW9uIjoxLCJvcGVyYXRpb24iOiJwdXQi….iVhLKy5_2QM45Xen…",
  "key": "docs/u.txt",
  "operation": "put",
  "expiresAt": "2026-01-01T12:05:00.000Z",
  "maxSize": 512
}
```

| Scénario | Statut | Remarques |
| --- | ---: | --- |
| `{"key":"docs/upload.txt"}` | `200` | `operation: "put"`, `maxSize: 1024`, `expiresAt` = maintenant + 300 s |
| `{"operation":"get","maxSize":2048,"ttlSeconds":60}` | `200` | `maxSize: null` — un jeton `get` ne porte pas de borne de taille |
| `maxSize: 200000000` | `413` | `errorCode: "STORAGE_PRESIGN_LIMIT_EXCEEDED"` (plafond 100 Mio) |
| `ttlSeconds: 0` ou `999999` | `500` | `errorCode: "STORAGE_CONFIG_INVALID"` (plage admise `1..86400`) |
| `key: "../escape.txt"` | `422` | `errorCode: "STORAGE_OBJECT_KEY_INVALID"` |

Le jeton vaut `<payload base64url>.<HMAC-SHA256>` et embarque version, opération,
bucket, clé, tenant, type de contenu, borne de taille, échéance et nonce.

### `POST /api/storage/presign/verify`

Corps : `{token?, operation?, size?, contentType?}`.

```json
{
  "bucket": "assets",
  "key": "docs/u.txt",
  "operation": "put",
  "maxSize": 512,
  "contentType": "text/plain",
  "expiresAt": "2026-01-01T12:05:00.000Z"
}
```

| Scénario | Statut | `errorCode` |
| --- | ---: | --- |
| jeton `put` valide, sans contrainte supplémentaire | `200` | — |
| même jeton rejoué | `200` | — (la vérification est en lecture seule) |
| `operation: "get"` sur un jeton `put` | `403` | `STORAGE_PRESIGN_SCOPE_DENIED` |
| `contentType: "application/json"` sur un jeton `text/plain` | `403` | `STORAGE_PRESIGN_SCOPE_DENIED` |
| `size` égal à `maxSize` | `200` | — (borne inclusive) |
| `size` supérieur à `maxSize` | `413` | `STORAGE_PRESIGN_LIMIT_EXCEEDED` |
| signature altérée ou jeton absent | `401` | `STORAGE_PRESIGN_INVALID` |
| jeton dont `expiresAt` est atteint | `410` | `STORAGE_PRESIGN_EXPIRED` |

L'expiration est évaluée en `expiresAt <= now` : un jeton est déjà expiré **à**
son échéance, pas une milliseconde plus tard.

### Quotas

`POST /api/storage/quotas` corps `{maxBytes?, maxObjects?}` — au moins une
dimension doit être positive.

| Requête | Statut | Effet |
| --- | ---: | --- |
| `{"maxObjects":1}` | `200` | le second upload est refusé `429 STORAGE_QUOTA_EXCEEDED` |
| `{"maxBytes":4,"maxObjects":0}` | `200` | un objet de 4 octets passe, 5 octets sont refusés (`maxObjects: 0` = objets illimités) |
| `{"maxBytes":0,"maxObjects":0}` | `422` | `errorCode: "STORAGE_QUOTA_INVALID"` |

`GET /api/storage/quotas` :

```json
{
  "count": 1,
  "usage": {"bytes": 4, "objects": 1, "bandwidthBytes": 0},
  "quotas": [{"id": "…", "scope": "bucket", "maxBytes": 4, "maxObjects": 0, "enforce": true}]
}
```

Le contrôle de quota s'exécute **avant** l'écriture de l'objet : un upload refusé
laisse `usage` inchangé.

### `GET /api/storage/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "capabilities": ["foundation", "providers", "presigned", "multipart", "images", "quotas", "antivirus", "lifecycle"],
  "counts": {"buckets": 0, "objects": 0, "variants": 0, "uploads": 0, "multipart": 0, "quotas": 0, "scans": 0, "lifecycleRules": 0},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`status` vaut `healthy` quand toutes les vérifications passent, `degraded` quand
une seule avertit et `unhealthy` quand une échoue. `health` ne fait qu'observer :
il ne déclare aucun bucket, donc `counts.buckets` et `counts.objects` valent `0`
sur un kernel neuf.

### Codes d'erreur exposés par l'exemple

| Code | Statut | Déclencheur |
| --- | ---: | --- |
| `STORAGE_CONFIG_INVALID` | 500 | TTL présigné hors `1..86400` |
| `STORAGE_PRESIGN_INVALID` | 401 | jeton malformé, altéré ou absent |
| `STORAGE_PRESIGN_EXPIRED` | 410 | jeton au-delà (ou à) son échéance |
| `STORAGE_PRESIGN_SCOPE_DENIED` | 403 | opération ou type de contenu hors du jeton |
| `STORAGE_PRESIGN_LIMIT_EXCEEDED` | 413 | borne de taille dépassée (émission ou vérification) |
| `STORAGE_OBJECT_NOT_FOUND` | 404 | id d'objet inconnu ou supprimé |
| `STORAGE_OBJECT_KEY_INVALID` | 422 | clé vide, ou segment `.`/`..`/vide |
| `STORAGE_CONTENT_TYPE_MISMATCH` | 422 | type MIME déclaré contredit la charge utile |
| `STORAGE_QUOTA_INVALID` | 422 | quota sans aucune dimension positive |
| `STORAGE_QUOTA_EXCEEDED` | 429 | dimension octets ou objets dépassée |

Les erreurs conservent l'enveloppe Raiton : `error`, `schemaVersion`,
`errorCode`, `code`, `statusCode`, `message`, `docsUrl`, `hint`, `requestId`.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `source/main.ts` | Construit l'`Application` depuis `raiton.config.ts` (port `5746`, préfixe `/api`), enregistre le plugin OpenAPI hors production et confie l'app à `ThreadInterface`. `StoragePlugin` est découvert via `raiton.artifacts`. |
| `source/controllers/storage.controller.ts` | Les neuf routes. Valide les entrées avec défauts, convertit les erreurs du module en `HttpException(message, status, code)`, ne décode le contenu que pour `text/plain`, `application/json`, `text/markdown` et garde le jeton présigné opaque. |
| `source/storage/bucket.ts` | `ensureBucket(kernel)` déclare `assets` (privé, tenant `demo`) une seule fois par kernel via une garde `WeakSet` ; une seconde déclaration lèverait `STORAGE_BUCKET_EXISTS`. |
| `tests/storage.test.ts` | 28 tests d'intégration via `Application.handle` + `MockReply`, avec une horloge contrôlable (`2026-01-01T12:00:00Z`) pour tester l'expiration présignée à la borne. Kernel et app neufs par test ; aucun port ouvert. |
| `.env.example` | Documente `RAITON_STORAGE_PRESIGN_SECRET` pour l'exécution locale. |
| `example.json` | Métadonnées du catalogue : titre, description, noms d'API, tags, port, statut. |
| `raiton.config.ts` | Configuration du projet (port, préfixe) lue par `main.ts`. |
| `README.md` / `README.fr.md` | Ce contrat, en anglais et en français. |

## Ce que montre l'exemple

- `finalizeUpload()` applique taille, politique MIME, hash SHA-256 et quotas
  avant que l'objet ne devienne `available`.
- La suppression détruit les octets mais conserve la ligne de métadonnées et la
  piste d'audit ; les lectures revérifient tenant et statut.
- `presigned.issue()` borne opération, type de contenu, taille et TTL, et
  `presigned.verify()` revérifie tout cela sans consommer le jeton.
- Les quotas ne sont appliqués qu'à l'écriture, avec une borne inclusive sur
  chaque dimension.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Upload** — charge utile exacte et SHA-256, clé/contenu par défaut, clé de
  traversée rejetée sans écriture, type MIME incohérent rejeté, clé réutilisée
  produisant deux objets.
- **Lecture** — charge utile exacte avec contenu décodé, `content: null` pour les
  types binaires, `404` pour id inconnu et supprimé.
- **Suppression** — charge utile exacte, lecture refusée ensuite, seconde
  suppression idempotente, trace conservée dans le listing, `404` pour id
  inconnu.
- **Présignature** — charges utiles exactes (URL, jeton, échéance), `get` sans
  borne de taille, plafond `maxSize` `413`, bornes de TTL `500`, clé de
  traversée `422`.
- **Vérification** — charge utile exacte, rejeu en lecture seule, opération
  erronée `403`, type de contenu erroné `403`, borne de taille inclusive, jeton
  altéré/absent `401`, expiration à l'échéance exacte `410`.
- **Quotas** — dimension objets, dimension octets à la borne exacte, quota
  invalide `422`, compteurs d'usage.
- **Santé** — adaptateur, capacités, compteurs et toutes les vérifications
  `pass`.

## Commandes utiles

```bash
bun raiton storage doctor
bun raiton storage bucket list --json
bun raiton routes
```

## Étapes suivantes

- [`24-vault-module`](../24-vault-module) — chiffrement d'enveloppe pour la
  classification et les secrets dont dépend le stockage.
- [`21-notify`](../21-notify) — notifier un utilisateur à la fin d'un upload.

# 24 — Module Vault

[English](./README.md) | **Français**

Coffre cryptographique avec **`@raiton/vault`** : clés par tenant, chiffrement
d'enveloppe AES-256-GCM, liaison AAD, rotation compatible avec le déchiffrement
des anciens chiffrés et piste d'audit.

- Framework : `raiton` `6.21.2-beta.46`
- Bolt : `@raiton/vault` (`LocalKmsProvider`, `MemoryVaultAdapter`)
- Runtime : **Bun** (`>= 1.4`)
- Port : `5747`, préfixe global `/api`

> Cet exemple cible le **module** `@raiton/vault`. L'exemple de coffre du
> framework (`28-vault-runtime`) couvre `VaultRuntime`, `@Encrypted()` et le
> crypto-shredding depuis `raiton/framework`.

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:vault-module
# http://localhost:5747/api/vault/health
```

Le provider KMS local et l'adaptateur mémoire sont réservés au développement : le
matériel de clé vit en mémoire du processus. En production, enregistrez un
provider KMS/HSM.

## Routes

| Méthode | Chemin | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/vault/encrypt` | `VaultController.encrypt` | Chiffre puis déchiffre un texte court |
| `POST` | `/api/vault/aad` | `aad` | Prouve la liaison AAD : bon AAD déchiffre, mauvais AAD échoue |
| `POST` | `/api/vault/keys` | `generateKey` | Génère une clé tenant (`encrypt` ou `sign`) |
| `GET` | `/api/vault/keys` | `keys` | Liste les clés du tenant (métadonnées seules) |
| `GET` | `/api/vault/keys/:alias` | `key` | Détail d'une clé avec politique de rotation et versions |
| `POST` | `/api/vault/rotate` | `rotate` | Fait tourner `customer-pii`, puis déchiffre l'ancien et le nouveau |
| `GET` | `/api/vault/audit` | `audit` | Entrées d'audit, les plus récentes d'abord (`?limit=`) |
| `GET` | `/api/vault/health` | `health` | Santé du kernel, KMS, compteurs de clés |

Toutes les routes sauf `POST /keys` et `GET /health` créent la clé
`customer-pii` au premier usage (`ensureKey`).

## Contrat HTTP

### `POST /api/vault/encrypt`

Corps : `{plaintext?, aad?}` — texte par défaut `"ada@example.com"`.

```json
{
  "keyAlias": "customer-pii",
  "keyVersion": 1,
  "algorithm": "aes-256-gcm",
  "aadBound": false,
  "ciphertextPrefix": "vTnoEjwdmUxnFpSyCHzZRa8E",
  "leaked": false,
  "roundtrip": true
}
```

| Corps | `aadBound` | Remarques |
| --- | --- | --- |
| `{}` | `false` | le texte par défaut est chiffré puis déchiffré |
| `{"plaintext":"ada@example.com"}` | `false` | `keyVersion` est la version active |
| `{"plaintext":"…","aad":"customer-42"}` | `true` | l'AAD est authentifié avec le chiffré |
| après une rotation | — | `keyVersion` suit la nouvelle version active (`2`, `3`, …) |

- `ciphertextPrefix` est constitué des 24 premiers caractères du chiffré base64 :
  le chiffré complet ne quitte jamais le handler.
- `leaked` est un test de sous-chaîne (`ciphertext.includes(plaintext)`) : c'est
  un garde-fou, pas une preuve, et il peut donner un faux positif sur des textes
  très courts, un caractère unique apparaissant dans presque toute chaîne base64.
- `roundtrip` prouve `decrypt(encrypt(x)) === x`.

### `POST /api/vault/aad`

Corps : `{plaintext?, aad?}` — défauts `"ada@example.com"` / `"customer-42"`.

```json
{
  "aadBound": true,
  "correctAadRoundtrip": true,
  "wrongAadRejected": true,
  "wrongAadCode": "VAULT_DECRYPT_FAILED"
}
```

Le handler chiffre une fois, déchiffre avec l'AAD de l'enveloppe (succès) puis
déchiffre à nouveau avec `<aad>-tampered`. Le second refus est **rapporté**, pas
levé, pour montrer les deux faces du chiffrement authentifié en un appel. Un
mauvais AAD ne renvoie jamais de clair ; le module lève
`VAULT_DECRYPT_FAILED` (HTTP `500`).

### `POST /api/vault/keys`

Corps : `{alias?, usage?}` — défauts `customer-pii` / `encrypt`.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `{"alias":"session-token","usage":"sign"}` | `200` | `algorithm: "ed25519"`, `currentVersion: 1`, `version: 1` |
| `{"alias":"customer-pii"}` sur un kernel neuf | `200` | crée la clé de démo à la demande |
| même alias deux fois | `409` | `errorCode: "VAULT_KEY_ALIAS_CONFLICT"` |

```json
{
  "id": "1fd57c90-…",
  "alias": "session-token",
  "usage": "sign",
  "algorithm": "ed25519",
  "status": "active",
  "currentVersion": 1,
  "version": 1
}
```

La génération n'est **pas** un upsert : un alias existant est un conflit, jamais
une regénération silencieuse. L'algorithme dérive de l'usage (`encrypt` →
`aes-256-gcm`, `sign` → `ed25519`).

### `GET /api/vault/keys`

```json
{
  "count": 1,
  "keys": [{
    "alias": "customer-pii",
    "usage": "encrypt",
    "algorithm": "aes-256-gcm",
    "status": "active",
    "currentVersion": 1
  }]
}
```

### `GET /api/vault/keys/:alias`

```json
{
  "id": "9cf2155f-…",
  "alias": "customer-pii",
  "usage": "encrypt",
  "algorithm": "aes-256-gcm",
  "status": "active",
  "currentVersion": 1,
  "rotation": {"intervalDays": 90, "graceDays": 7, "autoRotate": false, "reencrypt": false},
  "versions": [{"version": 1, "status": "active", "createdAt": "2026-…Z"}]
}
```

| Requête | Statut | Corps |
| --- | ---: | --- |
| alias connu | `200` | métadonnées et versions ; **aucun matériel de clé** |
| alias inconnu | `404` | `errorCode: "VAULT_KEY_NOT_FOUND"` |

La résolution se fait par alias, pas par id : l'alias est le nom stable que
possède l'appelant.

### `POST /api/vault/rotate`

```json
{
  "alias": "customer-pii",
  "fromVersion": 1,
  "toVersion": 2,
  "oldEnvelopeVersion": 1,
  "newEnvelopeVersion": 2,
  "oldEnvelopeStillDecrypts": true,
  "status": "active"
}
```

- Le handler chiffre **avant** la rotation, puis déchiffre l'ancienne enveloppe
  et en chiffre une nouvelle : la rotation est non cassante.
- Les rotations enchaînées donnent `1→2`, `2→3`, … ; chaque version précédente
  devient `deprecated` et la dernière reste `active`.

### `GET /api/vault/audit`

Query : `limit` (défaut `20`, plafond `50`). Les entrées sont renvoyées **les
plus récentes d'abord**.

```json
{
  "count": 3,
  "entries": [
    {"action": "key.rotate", "outcome": "success", "resourceType": "key", "keyVersion": 2, "occurredAt": "2026-…Z"},
    {"action": "key.use.decrypt", "outcome": "success", "resourceType": "key", "keyVersion": 1, "occurredAt": "2026-…Z"},
    {"action": "key.use.encrypt", "outcome": "success", "resourceType": "key", "keyVersion": 2, "occurredAt": "2026-…Z"}
  ]
}
```

| Requête | `count` |
| --- | --- |
| `?limit=3` après une rotation | `3` (les trois plus récentes) |
| pas de `limit` après une rotation | `5` — génération, chiffrement, rotation, déchiffrement, chiffrement |
| `?limit=abc` ou `?limit=0` | identique au défaut `20` (les valeurs invalides retombent) |

Actions d'audit écrites par l'exemple : `key.generate`, `key.use.encrypt`,
`key.use.decrypt`, `key.rotate`.

### `GET /api/vault/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "kms": "local",
  "capabilities": ["foundation", "keys", "kms", "envelope", "audit"],
  "contractVersion": "1.0.0",
  "keys": {"total": 1, "active": 1},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`health` ne fait qu'observer : sur un kernel neuf il renvoie
`keys: {total: 0, active: 0}`. Dès qu'une route a créé la clé, les compteurs
passent à `1`.

### Codes d'erreur exposés par l'exemple

| Code | Statut | Déclencheur |
| --- | ---: | --- |
| `VAULT_KEY_NOT_FOUND` | 404 | alias inconnu |
| `VAULT_KEY_ALIAS_CONFLICT` | 409 | génération d'un alias déjà existant |
| `VAULT_DECRYPT_FAILED` | 500 | AAD incohérent (rapporté par `/aad`, levé ailleurs) |

Les erreurs conservent l'enveloppe Raiton : `error`, `schemaVersion`,
`errorCode`, `code`, `statusCode`, `message`, `docsUrl`, `hint`, `requestId`.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `source/main.ts` | Construit l'`Application` depuis `raiton.config.ts` (port `5747`, préfixe `/api`), enregistre le plugin OpenAPI hors production et confie l'app à `ThreadInterface`. `VaultPlugin` est découvert via `raiton.artifacts`. |
| `source/controllers/vault.controller.ts` | Les huit routes. Normalise les défauts (`plaintext`, `aad`, `alias`, `usage`), convertit les erreurs du module en `HttpException(message, status, code)`, n'expose que des préfixes de chiffré et des métadonnées de clé, et rapporte le refus AAD sans le lever. |
| `source/vault/keys.ts` | `ensureKey(kernel)` garantit la clé `customer-pii` une fois par kernel : un `WeakSet` protège le chemin chaud et l'alias est listé d'abord, donc une clé créée via `POST /keys` est réutilisée au lieu de lever `VAULT_KEY_ALIAS_CONFLICT`. |
| `tests/vault.test.ts` | 16 tests d'intégration via `Application.handle` + `MockReply` ; un kernel neuf (`MemoryVaultAdapter`, `LocalKmsProvider`) et une app neuve par test. Aucun port ouvert. |
| `example.json` | Métadonnées du catalogue : titre, description, noms d'API, tags, port, statut. |
| `raiton.config.ts` | Configuration du projet (port, préfixe) lue par `main.ts`. |
| `README.md` / `README.fr.md` | Ce contrat, en anglais et en français. |

## Ce que montre l'exemple

- Le chiffrement d'enveloppe lie chaque chiffré à un id de clé **et** à une
  version immuable, donc la rotation ne casse jamais les données existantes.
- L'AAD transforme le chiffré en blob authentifié : les mêmes octets avec un
  autre AAD ne peuvent pas être déchiffrés.
- La génération de clé est explicite et protégée contre les conflits ; la
  rotation est additive (nouvelle version, précédente dépréciée).
- Chaque opération de clé est auditée avec acteur, version et résultat, et aucune
  réponse ne contient de clair ni de matériel de clé.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Chiffrement** — charge utile et jeu de clés exacts, texte par défaut, liaison
  AAD, longueur du préfixe de chiffré, absence de fuite, aller-retour, nouvelle
  version de clé après rotation.
- **AAD** — charge utile exacte pour les valeurs par défaut et pour un couple
  AAD/texte personnalisé, y compris le code `VAULT_DECRYPT_FAILED` de la
  tentative altérée.
- **Clés** — listing et détail exacts (politique de rotation, versions), aucun
  matériel de clé dans la charge utile, alias inconnu `404`, clé `sign` générée
  en `ed25519`, alias dupliqué `409` sans seconde clé.
- **Rotation** — charge utile exacte de la première rotation, rotations
  enchaînées `2→3`, versions `deprecated`/`active`, ancienne enveloppe toujours
  déchiffrable.
- **Audit** — ordre du plus récent au plus ancien, séquence d'actions exacte pour
  `limit=3`, cinq entrées après une rotation, `limit` invalide ou nul retombant
  sur le défaut.
- **Santé** — compteurs à zéro sur un kernel neuf, puis `healthy` avec
  `kms: "local"`, compteurs et toutes les vérifications `pass`.

## Commandes utiles

```bash
bun raiton vault doctor
bun raiton vault keys --json
bun raiton routes
```

## Étapes suivantes

- [`22-storage`](../22-storage) — stocker le chiffré produit par ce module.
- [`28-vault-runtime`](../28-vault-runtime) — `@Encrypted()` et crypto-shredding
  au niveau du framework.

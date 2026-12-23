# 28 — Runtime de coffre (framework)

[English](./README.md) | **Français**

Le coffre cryptographique du framework, sans le module `@raiton/vault` : clés
nommées et versionnées, chiffrement d'enveloppe AES-256-GCM, AAD, champs
`@Encrypted()`, signatures HMAC-SHA256, rotation, révocation,
crypto-shredding et traduction HTTP de chaque code `VaultError`.

Pour le module `@raiton/vault` (stockage de secrets, routes d'administration,
politiques), voir [`24-vault-module`](../24-vault-module).

- Framework : `raiton` `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5728`, préfixe global `/api`
- Provider : `local` (provider de clés en mémoire, développement et tests
  uniquement)

## Lancer

```bash
cp .env.example .env
bun install                # depuis la racine du dépôt
bun run dev:vault-runtime  # depuis la racine du dépôt
# ou
cd examples/28-vault-runtime && bun run dev
```

`RAITON_VAULT_MASTER_KEY` doit contenir au moins 32 caractères ; la valeur est
étirée par SHA-256 et emballe la matière des clés au repos. En dessous de 32
caractères, le provider local retombe sur une clé aléatoire propre au process
(les clés sont perdues au redémarrage). En production, enregistrez un provider
KMS/HSM avec `VaultRuntime.registerProvider()` et gardez `vault.provider`
différent de `local`.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/vault/health` | Nom du provider, nombre de clés et `ok` / `degraded` / `down` |
| `GET` | `/api/vault/keys` | Métadonnées de chaque version de clé (sans matière) |
| `POST` | `/api/vault/keys/rotate` | Crée la version suivante d'une clé |
| `POST` | `/api/vault/seal` | Chiffre un texte avec un AAD optionnel |
| `POST` | `/api/vault/open` | Déchiffre une enveloppe |
| `POST` | `/api/vault/sign` | Signe un payload en HMAC-SHA256 |
| `POST` | `/api/vault/verify` | Vérifie une signature en temps constant |
| `POST` | `/api/vault/accounts/seal` | Chiffre le champ `@Encrypted()` d'un compte |
| `POST` | `/api/vault/accounts/open` | Déchiffre le champ `@Encrypted()` d'un compte |
| `GET` | `/api/docs` | Page OpenAPI (hors production uniquement) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production uniquement) |

## Contrat HTTP

| Requête | Statut | Corps / code | Remarques |
| --- | ---: | --- | --- |
| `GET /api/vault/health` | `200` | `{"status":"degraded","provider":"local","keys":0,"message":"No key has been created yet"}` | Aucune clé : `degraded` |
| `GET /api/vault/health` après le premier seal | `200` | `{"status":"ok","provider":"local","keys":1}` | `message` disparaît dès qu'une clé existe |
| `GET /api/vault/keys` avant tout seal | `200` | `{"keys":[]}` | La création de clé est paresseuse, au premier `encrypt()` |
| `POST /api/vault/seal` `{"plaintext":"secret http","aad":"request:1"}` | `200` | `{"envelope":{…,"v":1,"keyId":"example","keyVersion":1,"aad":"request:1"}}` | `iv` 12 octets, `tag` 16 octets, base64 |
| `POST /api/vault/seal` `{"plaintext":""}` | `200` | enveloppe avec `ciphertext: ""` | La chaîne vide est un clair valide et fait l'aller-retour |
| `POST /api/vault/seal` `{"plaintext":42}` | `400` | `VALIDATION_ERROR` | `plaintext doit être une chaîne` |
| `POST /api/vault/open` `{"envelope":{…}}` | `200` | `{"plaintext":"secret http"}` | L'AAD est relu dans l'enveloppe |
| `POST /api/vault/open` `{}` | `400` | `VALIDATION_ERROR` | `envelope est requis` |
| `POST /api/vault/open` `{"envelope":{"v":2,…}}` | `400` | `VAULT_INVALID_ENVELOPE` | Seuls `v: 1` + `aes-256-gcm` sont acceptés |
| `POST /api/vault/open` AAD erroné | `422` | `VAULT_DECRYPT_FAILED` | Un AAD explicite remplace celui de l'enveloppe |
| `POST /api/vault/open` `keyId` / `keyVersion` inconnu | `404` | `VAULT_KEY_NOT_FOUND` | `Key "<id>" version <n> was not found` |
| `POST /api/vault/open` après `shred()` | `410` | `VAULT_KEY_DESTROYED` | Le crypto-shredding est définitif |
| `POST /api/vault/sign` `{"payload":"contrat"}` | `200` | `{"signature":"<base64url>"}` | Déterministe pour la version de clé courante |
| `POST /api/vault/verify` paire correcte | `200` | `{"valid":true}` | Comparaison avec contrôle de longueur puis `timingSafeEqual` |
| `POST /api/vault/verify` signature erronée ou vide | `200` | `{"valid":false}` | Une signature refusée n'est pas une erreur |
| `POST /api/vault/accounts/seal` `{"id","email","secret"}` | `200` | `{"account":{"id","email","secret":{…enveloppe…}}}` | Seul le champ décoré change |
| `POST /api/vault/accounts/open` compte scellé | `200` | `{"account":{"id","email","secret":"CVV-123"}}` | Reconstruit `Account` pour restaurer la métadonnée |
| `POST /api/vault/keys/rotate` `{"keyId":"example"}` | `200` | `{"key":{"id":"example","version":2,"status":"active"}}` | La version précédente devient `retired` |
| `POST /api/vault/keys/rotate` `{}` | `400` | `VALIDATION_ERROR` | `keyId est requis` |
| `POST /api/vault/keys/rotate` clé inconnue | `404` | `VAULT_KEY_NOT_FOUND` | `Key "other" does not exist` |
| `GET /api/vault/keys` après une rotation | `200` | versions `[1,"retired"],[2,"active"]` | Triées par identifiant puis version |
| `POST /api/vault/keys` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["GET"]` | Les métadonnées sont en lecture seule |

Une enveloppe scellée ressemble à ceci (champs non déterministes élidés) :

```json
{
  "envelope": {
    "v": 1,
    "keyId": "example",
    "keyVersion": 1,
    "algorithm": "aes-256-gcm",
    "iv": "<12 octets, base64>",
    "tag": "<16 octets, base64>",
    "ciphertext": "<base64>",
    "aad": "request:1",
    "createdAt": "2026-…"
  }
}
```

L'identifiant de clé vient de `vault.defaultKeyId` dans `raiton.config.ts`
(`example` ici). Le harness de test n'a pas de clé par défaut : ses enveloppes
portent donc `default`. Les deux noms désignent la même version 1 créée
paresseusement.

### Codes d'erreur

| Code | Statut | Émis par | Signification |
| --- | ---: | --- | --- |
| `VALIDATION_ERROR` | `400` | Gardes de `VaultController` | `envelope`/`keyId` manquant, `plaintext`/`aad` non chaîne |
| `VAULT_INVALID_ENVELOPE` | `400` | `Vault.decrypt()` | `v !== 1`, algorithme incorrect ou enveloppe `null` |
| `VAULT_KEY_NOT_FOUND` | `404` | `Vault.resolveKey()` / `Vault.decrypt()` / `rotate()` | Identifiant ou version inconnu, rotation d'une clé absente |
| `VAULT_KEY_REVOKED` | `410` | `LocalKeyProvider.getKey()` | Version de clé révoquée |
| `VAULT_KEY_DESTROYED` | `410` | `LocalKeyProvider.getKey()` / `unwrap()` | Matière de clé détruite (crypto-shredding) |
| `VAULT_KEY_USAGE_MISMATCH` | `422` | `Vault.decrypt()` | La clé n'est pas une clé AES-GCM |
| `VAULT_INVALID_KEY_MATERIAL` | `422` | `LocalKeyProvider` | Matière de clé invalide pour l'opération demandée |
| `VAULT_DECRYPT_FAILED` | `422` | `Vault.decrypt()` | AAD différent ou ciphertext/tag altéré |
| `VAULT_DISABLED` | `503` | Provider enregistré mais désactivé | Le coffre n'est pas configuré dans ce process |
| `METHOD_NOT_ALLOWED` | `405` | Routeur | Verbe incorrect ; `allowed` liste les verbes supportés |

La correspondance vit dans `VAULT_ERROR_STATUS`, en tête du contrôleur : les
contrats cryptographiques restent indépendants du transport.

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "VAULT_DECRYPT_FAILED",
  "errorCode": "VAULT_DECRYPT_FAILED",
  "statusCode": 422,
  "message": "Unable to decrypt the envelope",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/vault/",
  "requestId": "…"
}
```

## Essayer

```bash
curl http://localhost:5728/api/vault/health
# {"status":"degraded","provider":"local","keys":0,"message":"No key has been created yet"}

curl -X POST http://localhost:5728/api/vault/seal \
  -H 'content-type: application/json' \
  -d '{"plaintext":"IBAN FR76 0000","aad":"user:42"}'
# {"envelope":{"v":1,"keyId":"example","keyVersion":1,"algorithm":"aes-256-gcm",
#   "iv":"…","tag":"…","ciphertext":"…","aad":"user:42","createdAt":"2026-…"}}

# L'AAD voyage dans l'enveloppe ; le repasser est optionnel
curl -X POST http://localhost:5728/api/vault/open \
  -H 'content-type: application/json' \
  -d '{"envelope":{ …enveloppe précédente… }}'
# {"plaintext":"IBAN FR76 0000"}

# AAD erroné : le tag ne correspond plus
curl -i -X POST http://localhost:5728/api/vault/open \
  -H 'content-type: application/json' \
  -d '{"envelope":{ …enveloppe précédente… },"aad":"user:43"}'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"VAULT_DECRYPT_FAILED","statusCode":422,…}

curl -X POST http://localhost:5728/api/vault/sign \
  -H 'content-type: application/json' -d '{"payload":"contrat"}'
# {"signature":"7b1f…"}

curl -X POST http://localhost:5728/api/vault/keys/rotate \
  -H 'content-type: application/json' -d '{"keyId":"example"}'
# {"key":{"id":"example","version":2,"algorithm":"aes-256-gcm",
#   "status":"active","createdAt":"2026-…"}}

curl http://localhost:5728/api/vault/keys
# {"keys":[{"id":"example","version":1,…,"status":"retired","rotatedAt":"2026-…"},
#          {"id":"example","version":2,…,"status":"active"}]}
```

## Ce que montre l'exemple

- `raiton.config.ts` — `vault.enabled: true`, `provider: "local"`,
  `masterKeyEnv: "RAITON_VAULT_MASTER_KEY"`, `defaultKeyId: "example"`,
  `keyPrefix: "example"`, artefacts `controller`, `service`, `entity`.
- `source/main.ts` — construit l'`Application`, enregistre `openApiPlugin()` en
  développement. `VaultRuntime.configureFromProject()` s'exécute quand le thread
  voit `vault.enabled`.
- `source/vault/account.entity.ts` — DTO `Account` avec `@Encrypted() secret` ;
  le décorateur ne pose que des métadonnées, l'objet en mémoire reste lisible.
- `source/vault/secrets.service.ts` — façade `SecretsService` au-dessus de
  `VaultRuntime.get()` : `seal`, `open`, `sign`, `verify`, `keys`, `rotate`,
  `sealAccount` / `openAccount` via `encryptEntity()` / `decryptEntity()`,
  `health`.
- `source/controllers/vault.controller.ts` — surface HTTP, gardes d'entrée,
  table `VAULT_ERROR_STATUS` (`400/404/410/422/503`) et helper d'erreur
  `failWith()`.
- `tests/vault.test.ts` — 16 tests d'intégration : `createVaultHarness()` par
  test, `VaultRuntime.use()` / `reset()`, `Application.handle` + `MockReply`,
  aucun port.
- `example.json` — métadonnées du catalogue (titre, features, tags, port).
- `.env.example` — exemple de clé maîtresse (32 caractères et plus) et `PORT`.

## Concepts clés

### Chiffrement d'enveloppe

`vault.encrypt(text, {aad})` renvoie une enveloppe versionnée : `v` (format),
`keyId`, `keyVersion`, `algorithm`, `iv` (12 octets aléatoires), `tag` (tag
d'authentification GCM) et `ciphertext`, en base64. Rien n'est déterministe
sauf à réutiliser la même clé et le même IV, ce que l'API ne fait jamais : deux
chiffrements du même clair produisent des `iv` et `ciphertext` différents.

### L'AAD est authentifié, pas chiffré

`aad` est lié au ciphertext par le tag GCM et recopié dans l'enveloppe.
`decrypt()` utilise `options.aad ?? envelope.aad` : un client peut l'omettre
quand l'enveloppe voyage intacte, mais tout écart explicite produit
`VAULT_DECRYPT_FAILED`. Un `ciphertext`, `tag` ou `iv` altéré produit le même
code.

### Création paresseuse des clés

Le premier `encrypt()` sur un provider vide crée la version 1 de la clé par
défaut — `example` avec la configuration du projet, `default` dans le harness de
test. `keys()` reste vide jusque-là, et `health()` renvoie `degraded` avec
`"No key has been created yet"` ; une clé active le fait passer à `ok`.

### Sémantique de rotation

`rotate("example")` marque la version 1 `retired` (avec `rotatedAt`) et crée la
version 2 `active`. Conséquences vérifiées par la suite :

- les enveloppes scellées en version 1 restent déchiffrables (la version voyage
  avec l'enveloppe) ;
- les nouveaux `encrypt()` utilisent la version 2 ;
- `listKeys()` renvoie les deux versions, triées par identifiant puis version ;
- les signatures sont liées à la version : une signature produite **avant** la
  rotation ne se vérifie plus après ;
- tourner une clé inconnue lève `VAULT_KEY_NOT_FOUND` (`404` en HTTP).

### Crypto-shredding

`shred(keyId)` révoque toutes les versions de la clé et détruit la matière
emballée. Le déchiffrement échoue alors avec `VAULT_KEY_DESTROYED` (`410`).
`shred()` est idempotent (`true` au second appel), renvoie `false` pour une clé
inconnue, et laisse `health()` à `degraded` car aucune version active ne
subsiste. Un `encrypt()` ultérieur crée la version suivante, mais les enveloppes
détruites restent illisibles pour toujours : c'est la primitive d'effacement
RGPD. `shred()` n'a volontairement aucune route HTTP : l'effacement relève
d'une surface administrative, pas de ce contrôleur d'exemple.

### `@Encrypted()` à la frontière du stockage

`encryptEntity()` chiffre chaque propriété décorée et renvoie une copie
superficielle qui mémorise la métadonnée des champs ; `decryptEntity()` fait
l'inverse. `Account` reste donc lisible en mémoire et n'est chiffré qu'au
passage en persistance. `encryptFields()` / `decryptFields()` font de même pour
une liste explicite de champs sur un objet brut, en ignorant les valeurs `null`
et `undefined`. `openAccount()` reconstruit une instance d'`Account` car un
objet JSON perd la métadonnée de classe.

### Signatures

`sign()` est un HMAC-SHA256 avec la matière de la clé courante, encodé en
base64url, et reste déterministe pour une version de clé donnée. `verify()`
recalcule la signature attendue et compare octet par octet avec
`timingSafeEqual` après un contrôle de longueur : une signature vide ou tronquée
renvoie simplement `false` au lieu de lever une erreur.

## Tests

```bash
bun run test
bun x tsc -p tsconfig.json --noEmit
```

16 tests, 103 assertions, un harness neuf par test :

- **Enveloppe et AAD** — forme exacte (`v`, `keyId`, `keyVersion`, `algorithm`,
  longueurs base64, `createdAt` ISO), clair absent de l'enveloppe sérialisée,
  relecture de l'AAD depuis l'enveloppe, AAD différent, chaîne vide, unicode,
  IV/ciphertext uniques, `VAULT_INVALID_ENVELOPE`, `VAULT_KEY_NOT_FOUND`
  (identifiant et version), ciphertext altéré.
- **Signature, rotation, effacement** — HMAC déterministe, forme base64url,
  payload vide, signature vide/tronquée, ordre `retired`/`active` après
  rotation, anciennes enveloppes toujours lisibles, signatures invalidées par la
  rotation, `rotate()` sur une clé absente, idempotence de `shred()`, santé
  `degraded`, nouvelle version après shred.
- **Champs chiffrés** — aller-retour `@Encrypted()` avec `id`/`email` intacts,
  `encryptFields()`/`decryptFields()` sur un objet brut avec un champ `null`.
- **Façade applicative** — `seal`/`open` avec AAD, `keys()`, `rotate()`.
- **HTTP** — chemin heureux (seal, open avec et sans AAD, sign, verify vrai et
  faux, accounts seal/open, health), correspondance d'erreurs `400/404/410/422`,
  liste `keys`, rotation, `keyId` manquant, clé inconnue, `405` avec `allowed`.

## Commandes utiles

```bash
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton vault doctor --json
bun raiton vault keys --json
bun raiton routes
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| Enveloppes indéchiffrables après redémarrage | Pas de `.env`, ou `RAITON_VAULT_MASTER_KEY` de moins de 32 caractères (clé aléatoire du process) |
| `422 VAULT_DECRYPT_FAILED` sur une enveloppe intacte | Un `aad` explicite diffère de celui du scellement |
| `400 VAULT_INVALID_ENVELOPE` | L'enveloppe a été modifiée (`v`, `algorithm`) ou n'est pas un objet |
| `404 VAULT_KEY_NOT_FOUND` | `keyId`/`keyVersion` inconnu, ou `rotate()` sur une clé jamais créée |
| `410 VAULT_KEY_DESTROYED` | `shred()` est passé ; la matière a disparu par conception |
| `health` bloqué sur `degraded` | Aucune clé active : scellez quelque chose, ou tournez après un shred |
| Une signature ne se vérifie plus | La clé a été tournée ; le HMAC est lié à la version |
| Erreur de métadonnée au déchiffrement de compte | Un objet JSON brut a été passé au lieu d'un `Account` reconstruit |

## Étapes suivantes

- [`24-vault-module`](../24-vault-module) — le module `@raiton/vault` au-dessus
  de ce runtime (entités de secrets, routes de gestion, politiques).
- [`18-compliance`](../18-compliance) — audit et rétention autour du chiffrement.
- [`27-agent-runtime`](../27-agent-runtime) — l'autre runtime du framework.

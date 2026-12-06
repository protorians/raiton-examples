# 18 — Conformité

[English](./README.md) | **Français**

La conformité exécutable avec **`@raiton/compliance`** : classification des
données, masquage des PII, hooks de modules, une DSR (demande d'accès)
complète avec preuve, des politiques de conservation sous gel juridique, et
les décisions de transfert de résidence des données.

- Module : `@raiton/compliance` `0.0.1`
- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5742`, préfixe global `/api`

## Lancer

```bash
bun install                # depuis la racine du dépôt
bun run dev:compliance     # depuis la racine du dépôt
# ou
cd examples/18-compliance && bun run dev
```

Le serveur écoute sur **http://localhost:5742** avec le préfixe `/api`.
Ouvre <http://localhost:5742/api/docs> en développement pour parcourir la page
OpenAPI.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/compliance/classify` | Classifier un email PII et le masquer avec la politique |
| `POST` | `/api/compliance/dsr` | Ouvrir, vérifier et traiter une DSR (`access`, `erasure`, …) |
| `POST` | `/api/compliance/retention` | Déclarer une politique, l'exécuter, la prolonger sous gel, reprendre |
| `POST` | `/api/compliance/residency/transfer` | Vérifier et enregistrer un transfert inter-régions |
| `GET` | `/api/compliance/health` | Santé du noyau, adaptateur et capacités |
| `GET` | `/api/docs` | Page OpenAPI (hors production uniquement) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production uniquement) |

## Contrat HTTP

### `POST /api/compliance/classify`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"email":"ada@example.com"}` | `200` | `{"level":"pii","masking":"email","original":"ada@example.com","masked":"a***@example.com"}` | La stratégie de masquage vient de l'enregistrement de classification |
| `{"email":"   "}` | `200` | idem avec `original: "ada@example.com"` | Une entrée vide ou blanche retombe sur le sujet de démo |
| `{}` | `200` | idem avec `original: "ada@example.com"` | `email` est optionnel |

### `POST /api/compliance/dsr`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"requesterId":"ada"}` | `200` | `{"id":"<uuid>","type":"access","status":"completed","complete":true,"itemCount":2,"modules":["crm"],"checksum":"sha256:<64 hex>","format":"json","truncated":false,"exceptions":[]}` | Ouvrir → vérifier → traiter |
| `{"requesterId":"ada","format":"csv"}` | `200` | idem avec `"format":"csv"` et un autre checksum | L'export est en CSV, l'enveloppe reste en JSON |
| `{"requesterId":"ada","type":"erasure"}` | `200` | `{"status":"completed","complete":true,"itemCount":0,"modules":[],"checksum":null,"format":null,…}` | L'effacement supprime 2 lignes CRM, sans fichier d'export |
| `{"requesterId":"ada","verify":false}` | `403` | `{"error":true,"code":"COMPLIANCE_DSR_IDENTITY_REQUIRED","statusCode":403,…}` | `dsr.identityVerification` est appliqué par le noyau |
| `{"type":"rectification"}` | `422` | `{"error":true,"code":"COMPLIANCE_DSR_TYPE_INVALID","statusCode":422,…}` | Types permis : `access`, `erasure`, `portability`, `objection` |

### `POST /api/compliance/retention`

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"resourceId":"ada"}` | `200` | `{"policy":{"name":"crm-customers","durationDays":30,"action":"delete",…},"executed":{"status":"executed","affected":1,"hook":"crm"},"extended":{"status":"extended","message":"Conservation prolongée : litigation","dueAt":"<ISO>"},"afterRelease":{"status":"executed","affected":1,"hook":"crm"},"hold":{"activeBeforeRelease":true,"activeAfterRelease":false}}` | Suit deux exécutions et parcourt tout le cycle de vie |
| `{"resourceId":"bob","holdReason":"tax-audit"}` | `200` | `extended.message: "Conservation prolongée : tax-audit"` | Motif de gel personnalisé |
| `{"durationDays":0}` | `422` | `{"error":true,"code":"COMPLIANCE_RETENTION_DURATION_INVALID","statusCode":422,…}` | Bornes : `1 ≤ durationDays ≤ 3650` |
| `{"durationDays":3651}` | `422` | même code | La borne haute est exclusive |

### `POST /api/compliance/residency/transfer`

Le contrôleur déclare une règle une seule fois par noyau : `region: "eu"`,
`allowedRegions: ["eu","ca"]`, `deniedRegions: ["us"]`, sans base par défaut.

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"toRegion":"ca"}` | `200` | `{"approved":true,"reason":"allowed-region","fromRegion":"eu","toRegion":"ca",…}` | Destination explicitement autorisée |
| `{"toRegion":"us"}` | `403` | `{"error":true,"code":"COMPLIANCE_RESIDENCY_TRANSFER_DENIED","statusCode":403,…}` | Destination explicitement refusée |
| `{"toRegion":"br"}` | `422` | `{"error":true,"code":"COMPLIANCE_RESIDENCY_BASIS_REQUIRED","statusCode":422,…}` | Ni règle, ni base |
| `{"toRegion":"br","legalBasis":"scc"}` | `200` | `{"approved":true,"reason":"transfer-basis","legalBasis":"scc",…}` | La base fournie par l'appelant est enregistrée |

### `GET /api/compliance/health`

| Statut | Réponse |
| ---: | --- |
| `200` | `{"adapter":"memory","capabilities":["foundation","data-classification","retention","dsr","policies","evidence","reports","frameworks","data-residency"],…}` |

Les erreurs levées par le module sont mappées une fois dans le contrôleur
(`moduleError`) : le `code` du module est conservé et son `status` devient le
statut HTTP. Elles utilisent l'enveloppe du framework :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "COMPLIANCE_DSR_IDENTITY_REQUIRED",
  "statusCode": 403,
  "message": "L'identité du demandeur doit être vérifiée.",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Essayer

```bash
curl -X POST http://localhost:5742/api/compliance/classify \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com"}'
# {"level":"pii","masking":"email","original":"ada@example.com","masked":"a***@example.com"}

curl -X POST http://localhost:5742/api/compliance/dsr \
  -H 'content-type: application/json' \
  -d '{"requesterId":"ada"}'
# {"id":"…","type":"access","status":"completed","complete":true,"itemCount":2,
#  "modules":["crm"],"checksum":"sha256:…","format":"json","truncated":false,"exceptions":[]}

# La politique d'identité est appliquée par le noyau : pas de vérification, pas d'export
curl -i -X POST http://localhost:5742/api/compliance/dsr \
  -H 'content-type: application/json' \
  -d '{"requesterId":"ada","verify":false}'
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"COMPLIANCE_DSR_IDENTITY_REQUIRED","statusCode":403,…}

# Conservation : exécutée, puis prolongée sous gel juridique, puis reprise
curl -X POST http://localhost:5742/api/compliance/retention \
  -H 'content-type: application/json' \
  -d '{"resourceId":"ada"}'
# {"policy":{"name":"crm-customers","durationDays":30,"action":"delete",…},
#  "executed":{"status":"executed","affected":1,"hook":"crm"},
#  "extended":{"status":"extended","message":"Conservation prolongée : litigation","dueAt":"…"},
#  "afterRelease":{"status":"executed","affected":1,"hook":"crm"},
#  "hold":{"activeBeforeRelease":true,"activeAfterRelease":false}}

# Résidence : autorisée, refusée, base requise, base fournie
curl -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"ca"}'
# {"approved":true,"reason":"allowed-region",…}

curl -i -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"us"}'
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"COMPLIANCE_RESIDENCY_TRANSFER_DENIED",…}

curl -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"br","legalBasis":"scc"}'
# {"approved":true,"reason":"transfer-basis","legalBasis":"scc",…}
```

## Ce que montre cet exemple

- `source/main.ts` — le bootstrap : construit l'`Application` depuis
  `raiton.config.ts` (préfixe `/api`, port `5742`) et enregistre le plugin
  OpenAPI hors production. Le plugin de conformité est découvert via l'entrée
  `raiton.artifacts` de `@raiton/compliance`.
- `source/controllers/compliance.controller.ts` — la surface HTTP. Il mappe les
  erreurs du module une seule fois (`moduleError`), fournit les valeurs par
  défaut et déclare la règle de résidence une fois par noyau
  (`ensureResidencyRule`). Il n'implémente jamais lui-même la classification, la
  conservation ni la résidence.
- `source/compliance/crm.hooks.ts` — les hooks du module CRM consommés par le
  noyau : `classify`, `collect`, `erase`, `object` et `retain`.
  L'enregistrement est idempotent par noyau (`WeakSet`).
- `tests/compliance.test.ts` — 13 tests d'intégration via
  `Application.handle` avec un noyau neuf par test. Aucun port n'est ouvert.
- `raiton.config.ts` — `compliance.mode: "single"` et la liste des capacités
  (`data-classification`, `retention`, `dsr`, `policies`, `evidence`,
  `reports`, `frameworks`, `data-residency`).
- `example.json` — les métadonnées du catalogue : titre, description,
  fonctionnalités, tags, port et statut.

## Concepts clés

### Le noyau ne parcourt jamais ta base de données

La conformité ne lit et ne supprime des données que via les hooks des modules.
`crm.hooks.ts` déclare ce que possède le CRM ; `collect()` alimente les exports
d'accès, `erase()` alimente l'effacement, `retain()` alimente l'exécution de la
conservation. Sans hook, le noyau renvoie `complete: false` au lieu de faire
semblant.

### La classification et le masquage sont des données, pas des chaînes

`classify()` enregistre un enregistrement `Classification` (`level: "pii"`,
`masking: "email"`). `mask()` applique ensuite la stratégie enregistrée :
`ada@example.com → a***@example.com`. Une valeur sans `@` est masquée en
`[REDACTED]`.

### La vérification d'identité est une politique, pas un contrôle du contrôleur

`dsr.open()` démarre en `identity-verification`. `dsr.process()` refuse de
s'exécuter tant que `verifyIdentity()` n'a pas réussi, même si le contrôleur
saute l'appel : `403 COMPLIANCE_DSR_IDENTITY_REQUIRED`.

### Un gel de conservation prolonge, il ne supprime pas

Un gel actif correspondant à l'exécution (`resourceType`, `resourceId`,
`policyId` optionnel, non expiré) la fait passer en `status: "extended"`,
repousse `dueAt` à `hold.until` ou `now + graceDays`, et enregistre une preuve.
Après `releaseHold()`, la même exécution s'exécute et devient `executed`.

### Les décisions de résidence sont ordonnées

La règle est résolue par région et par tenant, puis évaluée dans cet ordre :
`deniedRegions` → `allowedRegions`/même région → `transferBasis`/base de
l'appelant. `transfer()` enregistre un `DataTransfer` avec preuve avant de
lever, donc une tentative refusée reste auditable.

### Des codes d'erreur stables

Chaque échec porte un code de module (`COMPLIANCE_*`) avec un statut HTTP fixe :
`403` identité/tenant/permission, `404` enregistrement inconnu, `409` conflit,
`422` entrée invalide, `429` budget. Le code ne varie jamais selon l'existence
d'un enregistrement.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Classification** — email masqué exact, payload exact, valeurs par défaut
  pour entrée vide/blanche et email absent.
- **DSR** — enveloppe d'accès complète (checksum `sha256:`, 2 éléments, `crm`),
  export CSV, effacement sans export, `403` sans identité, `422` sur type
  inconnu.
- **Conservation** — exécutée → prolongée sous gel → reprise après levée, flags
  du gel, motif de gel personnalisé, `422` sur durée `0` et `3651`.
- **Résidence** — `allowed-region`, `403` région refusée, `422` base manquante,
  `200 transfer-basis` avec la base fournie.
- **Santé** — adaptateur et liste exacte des capacités.

## Commandes utiles

```bash
bun raiton compliance doctor
bun raiton compliance scan --json
bun raiton inspect --json
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `403 COMPLIANCE_DSR_IDENTITY_REQUIRED` | La DSR a été traitée avant `verifyIdentity()`, ou `verify: false` a été envoyé |
| `422 COMPLIANCE_DSR_TYPE_INVALID` | Le type est hors de `access`, `erasure`, `portability`, `objection` |
| `retention` renvoie `extended` au lieu de `executed` | Un gel actif cible la même ressource ; appelle `releaseHold()` d'abord |
| `403 COMPLIANCE_RESIDENCY_TRANSFER_DENIED` | La région cible figure dans `deniedRegions` |
| `422 COMPLIANCE_RESIDENCY_BASIS_REQUIRED` | La cible n'est pas autorisée et aucune `legalBasis` n'a été fournie |
| `500 COMPLIANCE_ADAPTER_MISSING` | Le noyau a été construit sans adaptateur (`MemoryComplianceAdapter` en test) |

## Étapes suivantes

- [`19-i18n`](../19-i18n) — notifications de consentement et emails de DSR
  localisés.
- [`22-storage`](../22-storage) — stockage durable pour les exports et les
  preuves.

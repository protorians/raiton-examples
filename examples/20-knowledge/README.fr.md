# 20 — Knowledge & RAG

[English](./README.md) | **Français**

Un pipeline RAG complet avec **`@raiton/knowledge`** : connecteur mémoire,
ingestion, retrieval hybride sur un corpus contrôlé par ACL, citations, filtres
de classification et rapport de fraîcheur par source.

- Module : `@raiton/knowledge` `0.0.1`
- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5744`, préfixe global `/api`

## Lancer

```bash
bun install                  # depuis la racine du dépôt
bun run dev:knowledge        # depuis la racine du dépôt
# ou
cd examples/20-knowledge && bun run dev
```

Le serveur écoute sur **http://localhost:5744** avec le préfixe `/api`. Ouvre
<http://localhost:5744/api/docs> en développement pour parcourir la page
OpenAPI.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/knowledge/search` | Retrieval hybride avec citations et rapport de permissions |
| `GET` | `/api/knowledge/documents/:id` | Lire un document ingéré (`?tenantId=`) |
| `GET` | `/api/knowledge/collections` | Collections, modèle d'embedding et nombre de documents |
| `GET` | `/api/knowledge/sources` | Sources connectées et leur nombre de documents |
| `GET` | `/api/knowledge/freshness` | Rapport de péremption et commande de réindexation par source |
| `GET` | `/api/knowledge/health` | Santé du noyau, adaptateur et capacités |
| `GET` | `/api/docs` | Page OpenAPI (hors production uniquement) |
| `GET` | `/api/docs/json` | Document OpenAPI brut (hors production uniquement) |

Le corpus est ingéré au premier usage par `ensureCorpus()` : source `handbook`
(kind `memory`, tenant `demo`) avec deux documents :

| Document | Classification | Contenu |
| --- | --- | --- |
| `handbook/vacation` — « Vacation policy » | `internal` | 25 jours de congés payés, validation managériale |
| `handbook/security` — « Security policy » | `confidential` | authentification multi-facteurs, déclaration d'appareil perdu |

Les deux portent `acl: {visibility: "tenant", …}` : retrieval et lectures sont
cloisonnés au tenant `demo`, principal `ada`.

## Contrat HTTP

### `POST /api/knowledge/search`

Valeurs par défaut : requête « How many paid vacation days do employees
receive? », `topK: 3`, `threshold: 0`, `strategy: "hybrid"`.

| Corps de requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `{"query":"How many paid vacation days do employees receive?"}` | `200` | `{"strategy":"hybrid","fallback":null,"topK":3,"threshold":0,"rerank":true,"tookMs":…,"results":[{"documentId":"…","title":"Vacation policy","content":"…","score":0.…,"vectorScore":…,"lexicalScore":…,"documentVersion":1},…],"citations":[{"sourceName":"handbook","documentTitle":"Vacation policy","uri":"https://example.com/handbook/vacation","snippet":"…"}],"permissions":{"principalId":"ada","tenantId":"demo","filtered":0,"contradictions":[],"denied":0}}` | Le premier résultat est `Vacation policy` |
| `{"query":"vacation policy","topK":1,"strategy":"lexical"}` | `200` | `{"strategy":"lexical","topK":1,"results":[{"title":"Vacation policy","lexicalScore":>0,…}]}` | `topK` est respecté exactement |
| `{"query":"policy","threshold":0}` | `200` | `results` contient 2 entrées, chaque `score` vaut `0` | `policy` n'apparaît dans aucun contenu : le scoring lexical lit le contenu, pas les titres |
| `{"query":"policy","threshold":0.01}` | `200` | `results: []`, `citations: []` | La comparaison `score > threshold` est stricte ; `0` est éliminé |
| `{"query":"vacation","threshold":1}` | `200` | `results: []` | `threshold` est une borne haute, les scores n'atteignent jamais `1` ici |
| `{"query":"vacation","strategy":"vector"}` | `200` | `{"strategy":"vector","fallback":null,"results":[{"vectorScore":>0,…}]}` | Le store vectoriel est interrogé directement, sans fallback lexical |
| `{"query":"authentication","classification":"confidential"}` | `200` | `results: [{"title":"Security policy",…}]` | Filtre serveur sur l'ACL du document |
| `{"query":"vacation","classification":"internal"}` | `200` | `results: [{"title":"Vacation policy",…}]` | |
| `{"query":"vacation","classification":"restricted"}` | `200` | `results: []`, `citations: []` | Aucune correspondance est une réponse vide, pas une erreur |
| `{"query":"vacation","classification":"pii"}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Niveaux : `public`, `internal`, `confidential`, `restricted` |
| `{"query":"vacation","topK":50}` ou `{"topK":0}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Bornes : `1 ≤ topK ≤ 10`, entier |
| `{"query":"vacation","threshold":1.5}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Bornes : `0 ≤ threshold ≤ 1` |
| `{"query":"vacation","strategy":"semantic"}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Stratégies : `hybrid`, `vector`, `lexical` |
| `{"query":"   "}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_EMPTY_QUERY",…}` | Requête blanche |

`permissions` est le rapport d'accès du module : `filtered` compte les
documents écartés par l'ACL, `denied` les accès refusés, `contradictions` les
preuves contradictoires.

### `GET /api/knowledge/documents/:id`

| Requête | Statut | Réponse | Remarques |
| --- | ---: | --- | --- |
| `/api/knowledge/documents/<id>` | `200` | `{"id":"…","externalId":"handbook/vacation","title":"Vacation policy","version":1,"status":"indexed","classification":"internal","chunkCount":>0,"sourceId":"…","collectionId":"…","content":"…25 days of paid vacation…"}` | Le tenant vaut `demo` par défaut ; le principal en est dérivé |
| `/api/knowledge/documents/does-not-exist` | `404` | `{"code":"KNOWLEDGE_DOCUMENT_NOT_FOUND",…}` | |
| `/api/knowledge/documents/<id>?tenantId=other` | `403` | `{"code":"KNOWLEDGE_PERMISSION_DENIED",…}` | Échoue en mode fermé : un tenant différent est une erreur de permission, pas un 404 |

### `GET /api/knowledge/collections`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"count":1,"collections":[{"id":"…","name":"…","embeddingModel":"…","embeddingVersion":"…","strategy":"hybrid","chunkSize":…,"documents":2}]}` |

### `GET /api/knowledge/sources`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"count":1,"sources":[{"id":"…","name":"handbook","kind":"memory","status":"connected","collectionId":"…","documentCount":2}]}` |

### `GET /api/knowledge/freshness`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"checkedAt":"<ISO>","ttlDays":30,"staleDocuments":0,"dueSources":0,"command":"raiton knowledge reindex","sources":[{"name":"handbook","due":false,"lagHours":…,"staleDocuments":0,"lastSyncedAt":"<ISO>","command":"raiton knowledge reindex"}]}` |

Une source synchronisée à l'instant n'est ni due ni périmée. Les documents plus
anciens que `ttlDays` (30 par défaut) deviennent des `staleDocuments` ; une
source qui en contient devient `due: true` et `dueSources` la compte.
`command` est la commande CLI exacte à lancer.

### `GET /api/knowledge/health`

| Statut | Extrait de réponse |
| ---: | --- |
| `200` | `{"adapter":"memory","capabilities":[…,"retrieval",…,"freshness",…],…}` |

Les erreurs du module sont mappées une fois dans le contrôleur
(`moduleError`) : le `code` du module est conservé et son `status` devient le
statut HTTP. Enveloppe :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "KNOWLEDGE_DOCUMENT_NOT_FOUND",
  "statusCode": 404,
  "message": "…",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Essayer

```bash
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' \
  -d '{"query":"How many paid vacation days do employees receive?"}'
# {"strategy":"hybrid","fallback":null,"topK":3,"threshold":0,"rerank":true,
#  "results":[{"documentId":"…","title":"Vacation policy","score":0.…,…},…],
#  "citations":[{"sourceName":"handbook","documentTitle":"Vacation policy",
#                "uri":"https://example.com/handbook/vacation","snippet":"…"},…],
#  "permissions":{"principalId":"ada","tenantId":"demo","filtered":0,
#                 "contradictions":[],"denied":0}}

# La classification est un filtre ACL côté serveur
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' \
  -d '{"query":"authentication","classification":"confidential"}'
# {"results":[{"title":"Security policy",…}],"citations":[{"documentTitle":"Security policy",…}],…}

# Les scores sont comparés strictement : un score nul est éliminé par le plus petit seuil
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' -d '{"query":"policy","threshold":0.01}'
# {"results":[],"citations":[],…}

# Document inconnu
curl -i http://localhost:5744/api/knowledge/documents/does-not-exist
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"KNOWLEDGE_DOCUMENT_NOT_FOUND",…}

# Une lecture inter-tenant échoue en mode fermé
curl -i "http://localhost:5744/api/knowledge/documents/<id>?tenantId=other"
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"KNOWLEDGE_PERMISSION_DENIED",…}

curl http://localhost:5744/api/knowledge/freshness
# {"ttlDays":30,"staleDocuments":0,"dueSources":0,
#  "command":"raiton knowledge reindex","sources":[{"name":"handbook","due":false,…}]}
```

## Ce que montre cet exemple

- `source/main.ts` — le bootstrap : construit l'`Application` depuis
  `raiton.config.ts` (préfixe `/api`, port `5744`) et enregistre le plugin
  OpenAPI hors production.
- `source/controllers/knowledge.controller.ts` — la surface HTTP. Il valide
  `topK`, `threshold`, `strategy` et `classification` avant d'appeler le noyau,
  mappe les erreurs du module une seule fois (`moduleError`), et ne score ni ne
  filtre jamais les documents lui-même.
- `source/knowledge/corpus.ts` — `ensureCorpus()` enregistre un
  `MemoryConnector` avec deux documents porteurs d'ACL et les ingère une fois
  par noyau. La valeur mise en cache est la **promesse** d'ingestion, donc les
  requêtes concurrentes attendent au lieu de lancer une seconde ingestion.
- `tests/knowledge.test.ts` — 18 tests d'intégration via
  `Application.handle` avec un noyau neuf par test. Aucun port n'est ouvert.
- `raiton.config.ts` — `knowledge.mode: "single"`, l'adaptateur mémoire et les
  valeurs de retrieval par défaut.
- `example.json` — les métadonnées du catalogue : titre, description,
  fonctionnalités, tags, port et statut.

## Concepts clés

### L'ACL fait partie du document

`acl: {visibility: "tenant", classification: "internal"}` est recopiée sur le
document ingéré. Le retrieval l'applique deux fois : cloisonnement tenant
(principal `ada` dans `demo`) et `filters.classification` optionnel. Les
métadonnées ne sont pas décoratives — ce sont des entrées de contrôle d'accès.

### Le classement est explicable

Chaque résultat porte `score`, `vectorScore` et `lexicalScore` (arrondis à 4
décimales), donc on peut dire quel signal a produit la correspondance.
`strategy` nomme ce qui a réellement tourné et `fallback` enregistre une
dégradation (`null` quand la stratégie demandée a répondu seule).

### Le scoring lexical lit le contenu, pas les titres

Une requête composée de mots présents uniquement dans les titres vaut `0`.
C'est pourquoi le test de frontière utilise `"policy"` : avec `threshold: 0`
les deux documents sont conservés avec `score: 0` ; avec `threshold: 0.01` les
deux sont éliminés. La comparaison est stricte (`score > threshold`).

### Threshold et topK sont un contrat, pas une indication

`topK` est borné à `1..10` et `threshold` à `0..1` ; une valeur hors bornes est
un `422`, jamais un écrêtage silencieux. Un résultat filtré vide est un `200`
valide avec `results` et `citations` vides.

### Le multi-tenant échoue en mode fermé

`getDocument()` reçoit à la fois `tenantId` et un principal portant le même
tenant. Un `?tenantId=other` divergent lève `403 KNOWLEDGE_PERMISSION_DENIED` —
l'existence de l'enregistrement n'est pas divulguée par un `404`.

### La fraîcheur est un rapport, pas un cron

`freshness.due("demo")` compare `lastSyncedAt` à `ttlDays`, compte les documents
périmés par source et renvoie la `command` de remédiation exacte
(`raiton knowledge reindex`). L'exemple l'expose pour brancher des alertes sans
inventer de seuils.

## Tests

```bash
bun run test
```

- **Retrieval** — ingestion, citations (`handbook`, URI, snippet), rapport de
  permissions, scores lexicaux de `topK: 1`, frontière score `0` contre
  `threshold: 0.01`, réponse vide à `threshold: 1`, stratégie vectorielle sans
  fallback.
- **Classification** — `confidential` ne renvoie que `Security policy`,
  `internal` que `Vacation policy`, `restricted` vide, `422` niveau inconnu.
- **Validations de retrieval** — `topK` `50`/`0`, requête blanche,
  `threshold: 1.5`, stratégie inconnue.
- **Documents et tenant** — document exact (external id, statut,
  classification, contenu), `404` inconnu, `403` inter-tenant.
- **Inventaire** — collections avec compteurs, sources, rapport de fraîcheur
  exact, santé avec les capacités `retrieval` et `freshness`.

## Commandes utiles

```bash
bun raiton knowledge doctor
bun raiton knowledge reindex
bun raiton inspect --json
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `results` vide avec `threshold: 0.01` | Les scores lexicaux valent `0` ; les mots de la requête ne figurent pas dans les contenus |
| `422 KNOWLEDGE_RETRIEVAL_INVALID` | `topK` hors `1..10`, `threshold` hors `0..1`, `strategy` ou `classification` inconnue |
| `422 KNOWLEDGE_RETRIEVAL_EMPTY_QUERY` | La requête est blanche après trim |
| `403 KNOWLEDGE_PERMISSION_DENIED` | Le tenant/principal demandé ne possède pas le document (mode fermé) |
| `404 KNOWLEDGE_DOCUMENT_NOT_FOUND` | L'id n'a jamais été ingéré dans ce noyau |
| Aucun résultat du tout | Le corpus a été ingéré dans un autre noyau ; `KnowledgeRuntime.reset()` le vide |
| `freshness` affiche `due: true` | `lastSyncedAt` est plus vieux que `ttlDays` ; lance `raiton knowledge reindex` |

## Étapes suivantes

- [`19-i18n`](../19-i18n) — localiser les réponses et les citations.
- [`16-ai`](../16-ai) — résumer les passages récupérés avec le module IA.

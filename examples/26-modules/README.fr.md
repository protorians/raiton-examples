# 26 — Modules (framework)

[English](./README.md) | **Français**

Modules Raiton à capacités : adaptateurs mémoire, dépendances, cycle de vie,
découverte de services, health-checks et configuration d'installation.

## Lancer

```bash
bun install
bun run dev:modules
# http://localhost:5726/api/modules
```

## Contrat HTTP

| Méthode | Chemin | Succès | Erreurs (statut HTTP + code) |
| --- | --- | --- | --- |
| `GET` | `/api/modules` | `200` — modules installés (`name`, `status`, `capabilities`, `version`, `installedAt`, `error`) | — |
| `GET` | `/api/modules/health` | `200` — `{modules: {name: ModuleHealth}}` | — |
| `GET` | `/api/modules/:name` | `200` — détail (`adapter`, `config`, `provides`, `requires`, `stoppedAt`, `error`) | `404 MODULE_NOT_FOUND` |
| `GET` | `/api/modules/:name/capabilities` | `200` — `enabled` vs `declared` (`requires`, `default`, `optional`) | `404 MODULE_NOT_FOUND` |
| `POST` | `/api/modules/:name/stop` | `200` — `{name, status: "stopped"}` | `404 MODULE_NOT_FOUND`, `409 MODULE_NOT_INSTALLED` |
| `POST` | `/api/modules/notifications/send` | `200` — `{notification, sent}` | `409 MODULE_NOT_INSTALLED`, `409 MODULE_CAPABILITY_MISSING`, `409 MODULE_SERVICE_MISSING`, `422 INVALID_NOTIFICATION` |
| `POST` | `/api/modules/audit/record` | `200` — `{recorded, entries}` | `409 MODULE_NOT_INSTALLED`, `409 MODULE_SERVICE_MISSING`, `422 INVALID_AUDIT_ENTRY` |

Les deux routes de service sont statiques (`notifications`, `audit`) ; un autre
nom de module retombe dans le `404 NOT_FOUND` générique du routeur. L'arrêt
n'est **pas** idempotent : un second appel donne `409 MODULE_NOT_INSTALLED`,
ce qui distingue « déjà arrêté » de « n'a jamais existé » (`404`).

### Erreurs d'installation (levées par `ModuleManager.install()`)

| Code | Déclencheur |
| --- | --- |
| `MODULE_INVALID` | Nom vide, auto-dépendance, capacité vide ou dupliquée |
| `MODULE_CAPABILITY_MISSING` | Capacité non déclarée, ou capacité dont un prérequis est explicitement désactivé |
| `MODULE_DEPENDENCY_MISSING` | `requires` cible un module non installé, ou le graphe contient un cycle |
| `MODULE_INSTALL_FAILED` | `adapter.create()` ou `setup()` a échoué ; l'état devient `failed` avec `error` |

Un module en échec rapporte `down`, un module arrêté rapporte `degraded`, un
module installé rapporte ce que renvoient son `health()` ou l'adaptateur.

### Règles d'entrée

- `notifications/send` — `channel` doit valoir `email` ou `sms` ; `to` et
  `message` sont `trim()` et doivent être non vides. Un canal n'est accepté que
  si la capacité du module est active (`sms` exige `email`).
- `audit/record` — `action` est `trim()` et doit être non vide.

## Exemples

Inventaire et santé :

```bash
curl http://localhost:5726/api/modules
```

```json
{
  "modules": [
    {"name": "analytics", "status": "installed", "capabilities": ["events"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.256Z"},
    {"name": "audit", "status": "installed", "capabilities": ["trail"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.255Z"},
    {"name": "notifications", "status": "installed", "capabilities": ["email", "sms"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.255Z"}
  ]
}
```

```json
{
  "modules": {
    "notifications": {"status": "ok", "details": {"from": "noreply@example.com", "sent": 0}},
    "audit": {"status": "ok", "details": {"entries": 0}},
    "analytics": {"status": "degraded", "message": "No analytics endpoint configured", "details": {"endpoint": null}}
  }
}
```

Capacités — activées versus déclarées :

```json
{
  "name": "notifications",
  "enabled": ["email", "sms"],
  "declared": [
    {"name": "email", "requires": [], "default": true, "optional": false, "enabled": true},
    {"name": "sms", "requires": ["email"], "default": false, "optional": false, "enabled": true}
  ]
}
```

Appeler un service de module par HTTP :

```bash
curl -X POST http://localhost:5726/api/modules/notifications/send \
  -H 'content-type: application/json' \
  -d '{"channel":"email","to":"ada@example.com","message":"Bienvenue"}'
```

```json
{
  "notification": {"channel": "email", "to": "ada@example.com", "message": "Bienvenue", "at": "2026-12-05T20:55:59.265Z"},
  "sent": 1
}
```

```bash
curl -X POST http://localhost:5726/api/modules/audit/record \
  -H 'content-type: application/json' \
  -d '{"action":"account.created"}'
```

```json
{"recorded": "account.created", "entries": 1}
```

Bornes :

```json
{"message": "channel must be \"email\" or \"sms\"", "statusCode": 422, "errorCode": "INVALID_NOTIFICATION", "error": true, "code": "INVALID_NOTIFICATION"}
```

Avec `notifications` installé en `{capabilities: ["email"]}`, le même payload
`email` réussit alors que `{"channel":"sms", …}` renvoie
`409 MODULE_CAPABILITY_MISSING`.

## Fichier par fichier

| Fichier | Rôle |
| --- | --- |
| `source/modules/notifications.module.ts` | `defineModule()` avec `email` (défaut) et `sms` (`requires: ["email"]`), `MemoryNotificationsAdapter` (`send`, `health`, `close`), jetons `notifications:service` et `notifications:adapter`. |
| `source/modules/audit.module.ts` | Singleton de classe `@Module()` : `setup()` enregistre `audit:service`, `record()`, getter `trail`, `teardown()` vide les entrées, `health()` expose le compteur. |
| `source/modules/analytics.module.ts` | `defineModule()` avec `events` (défaut) et `experiments` (`requires: ["events"]`) ; `MemoryAnalyticsAdapter` renvoie `degraded` sans `endpoint`, `ok` avec. |
| `source/controllers/modules.controller.ts` | Inventaire, santé, détail, capacités, arrêt (`ModuleError` → `409`) et les deux routes de service qui résolvent les jetons via `ModuleManager.current.locator`. |
| `source/main.ts` | Application sur le port `5726`, préfixe `/api`, OpenAPI sur `/docs` hors production. |
| `raiton.config.ts` | Allowlist `modules.install`, capacités et options par module (`notifications.from`, `analytics.endpoint`). |
| `.env.example` | `PORT=5726`, `NODE_ENV=development` ; aucun secret requis. |
| `tests/modules.test.ts` | Isolation `createModuleHarness()`, résolution des capacités, ordre des dépendances, installations désactivée/déjà faite/en échec, nettoyage à l'arrêt et toutes les routes HTTP. |

## Capacités

`notifications` déclare :

```ts
capabilities: [
  {name: "email", default: true},
  {name: "sms", requires: ["email"]},
]
```

Une sélection `["sms"]` active donc `email` automatiquement. Une configuration
contradictoire (`email: false`, `sms: true`) échoue avec
`MODULE_CAPABILITY_MISSING` avant tout appel à `setup()`. Arrêter un module
appelle `teardown()` puis `close()` de l'adaptateur et retire `notifications` et
`notifications:adapter` du locator.

## Tests

```bash
bun run test
```

La suite couvre : installation fonctionnelle avec adaptateur et services,
prérequis de capacités (y compris la forme objet contradictoire), ordre des
dépendances, santé `ok`/`degraded`/`down`, modules de classe et teardown,
modules désactivés (`skipped: "disabled"`), réinstallation idempotente,
`requires` manquant, `optionalRequires` toléré, `MODULE_INSTALL_FAILED`, cycles
de dépendances, nettoyage du locator à l'arrêt, routes HTTP
inventaire/santé/détail/capacités/arrêt, envoi de notification avec barrière de
capacité et payloads `422`, journal d'audit et tous les chemins `404`/`409`.

## Commandes utiles

```bash
bun run test
bun raiton module list --json
bun raiton module inspect notifications
```

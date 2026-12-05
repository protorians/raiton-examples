# 19 — Internationalisation

**English** | [Français](./README.fr.md)

Typed, versioned internationalisation with **`@raiton/i18n`**: ICU
plurals, a real fallback chain, `Accept-Language` negotiation, tenant-scoped
overrides, locale-aware value formatting and catalog publication.

- Module: `@raiton/i18n` `0.0.1`
- Framework: `raiton` `6.20.1-beta.42`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5743`, global prefix `/api`

## Run

```bash
bun install              # from the repository root
bun run dev:i18n         # from the repository root
# or
cd examples/19-i18n && bun run dev
```

The server listens on **http://localhost:5743** with the `/api` prefix. Open
<http://localhost:5743/api/docs> in development to browse the OpenAPI page.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/i18n/translate` | Translate a key with variables, returning the trace |
| `GET` | `/api/i18n/messages/:key` | Resolve one key (`?locale=`, `?count=`), strict mode |
| `GET` | `/api/i18n/locales` | Registered locales, fallback chains and catalogs |
| `POST` | `/api/i18n/validate` | Validate an ICU template before publishing |
| `POST` | `/api/i18n/overrides` | Declare a tenant override and prove it does not leak |
| `GET` | `/api/i18n/negotiate` | Negotiate a locale from `Accept-Language` |
| `POST` | `/api/i18n/format` | Format a number, date or currency with `Intl` |
| `POST` | `/api/i18n/publish` | Publish a versioned catalog of messages |
| `GET` | `/api/i18n/health` | Kernel health, mode and capabilities |
| `GET` | `/api/docs` | OpenAPI page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

Both catalogs are seeded on first use by `ensureCatalog()`: `fr` and `en`,
version `1.0.0`, namespace `app`. Keys: `welcome`, `inbox` (ICU plural),
`price` (number with EUR) and, French only, `beta` — which is what makes the
`en → fr` fallback observable.

## HTTP contract

### `POST /api/i18n/translate`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"key":"inbox","locale":"en","count":3}` | `200` | `{"key":"inbox","locale":"en","value":"You have 3 messages.","fallbackUsed":false,"chain":["en","fr"],"source":"translation","missing":[]}` | Defaults: key `inbox`, locale `en`, count `3` |
| `{"key":"beta","locale":"en"}` | `200` | `{"value":"Fonctionnalité en avant-première","locale":"fr","fallbackUsed":true,"chain":["en","fr"],"source":"translation",…}` | `beta` only exists in French; the resolved locale is `fr` |

### `GET /api/i18n/messages/:key`

| Request | Status | Response | Notes |
| --- | ---: | --- | --- |
| `/api/i18n/messages/welcome?locale=en` | `200` | `{"key":"welcome","locale":"en","value":"Welcome","source":"translation","fallbackUsed":false,"chain":["en","fr"],"missing":[]}` | Default locale `fr` |
| `/api/i18n/messages/inbox?locale=fr&count=1` | `200` | `value: "Vous avez 1 message."` | `one` plural branch |
| `/api/i18n/messages/inbox?locale=en&count=0` | `200` | `value: "You have 0 messages."` | `other` branch for zero |
| `/api/i18n/messages/inbox?locale=fr` | `422` | `{"code":"I18N_VARIABLE_MISSING",…}` | Strict mode: a missing ICU variable is an error |
| `/api/i18n/messages/inbox?locale=fr&count=abc` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | `count` must be finite |
| `/api/i18n/messages/nope?locale=en` | `404` | `{"code":"I18N_MESSAGE_NOT_FOUND",…}` | `missing: "error"` in strict mode |

### `GET /api/i18n/locales`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"count":2,"locales":[{"code":"en","enabled":true,"direction":"ltr","fallback":["fr"],"chain":["en","fr"]},…],"catalogs":[{"namespace":"app","locale":"fr","version":"1.0.0","status":"active","messages":4},…]}` |

### `POST /api/i18n/validate`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"message":"Vous avez {count, plural, one {# message} other {# messages}}."}` | `200` | `{"valid":true,"variables":["count"],"formats":["plural"]}` | Pure analysis, nothing is stored |
| `{"message":"Bonjour {name"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Malformed ICU |
| `{"message":"  "}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Empty template |

### `POST /api/i18n/overrides`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"tenantId":"acme","key":"welcome","locale":"fr","value":"Bienvenue chez Acme"}` | `200` | `{"override":{"tenantId":"acme","key":"welcome","locale":"fr","version":"1.0.0",…},"tenantValue":"Bienvenue chez Acme","catalogValue":"Bienvenue","isolated":true}` | Same key rendered with and without the tenant |
| `{"tenantId":"acme","key":"welcome","locale":"fr","value":"   "}` | `422` | `{"code":"I18N_OVERRIDE_INVALID",…}` | Blank value |

### `GET /api/i18n/negotiate`

| Request query | Status | Response | Notes |
| --- | ---: | --- | --- |
| `acceptLanguage=en-US,en;q=0.9` | `200` | `{"locale":"en","matched":true,"source":"header","reason":"language:en","chain":["en","fr"],…}` | Region subtag falls back to the language |
| `acceptLanguage=de-DE,fr;q=0.4,en;q=0.9` | `200` | `{"locale":"en","requested":["de-DE","en","fr"],"reason":"exact",…}` | Header entries are sorted by descending q-value before matching |
| `acceptLanguage=fr&preferred=en` | `200` | `{"locale":"en","source":"preference","reason":"exact",…}` | `preferred` (comma-separated) wins over the header |
| `acceptLanguage=de-DE` | `200` | `{"locale":"fr","matched":false,"source":"default","reason":"unsupported",…}` | No match: default locale, no error |

### `POST /api/i18n/format`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"value":1234.5,"locale":"fr"}` | `200` | `{"kind":"number","locale":"fr","value":"1 234,5","format":"decimal"}` | Default kind `number`, default locale `fr` |
| `{"value":1234.5,"locale":"en"}` | `200` | `value: "1,234.5"` | |
| `{"value":0.256,"locale":"en","format":"percent"}` | `200` | `{"value":"26%","format":"percent",…}` | `format` selects the style |
| `{"kind":"currency","value":1234.5,"locale":"fr"}` | `200` | `{"value":"1 234,50 €","format":"EUR",…}` | Currency defaults to EUR |
| `{"kind":"currency","value":1234.5,"locale":"en","format":"usd"}` | `200` | `{"value":"$1,234.50","format":"USD",…}` | Explicit code, upper-cased |
| `{"kind":"date","value":"2026-01-15T12:00:00.000Z","locale":"fr","format":"short"}` | `200` | `{"value":"15/01/2026","format":"short",…}` | ISO input, localized output |
| `{"kind":"relative","value":1}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Kinds: `number`, `date`, `currency` |
| `{"value":"abc"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Unparsable value |
| `{"locale":"fr"}` | `422` | `{"code":"I18N_MESSAGE_INVALID",…}` | Missing value |

### `POST /api/i18n/publish`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"locale":"fr","version":"1.0.0","messages":[{"key":"extra","value":"Extra"}]}` | `409` | `{"code":"I18N_CATALOG_CONFLICT",…}` | Same version, different content |
| `{"locale":"fr","version":"1.1.0","messages":[{"key":"welcome","value":"Bienvenue à tous"},{"key":"extra","value":"Extra"}]}` | `200` | `{"namespace":"app","locale":"fr","version":"1.1.0","status":"active","messages":2,"translations":2,"created":1,"updated":1,"warnings":0}` | New version replaces the active translations |
| `{"locale":"de","messages":[{"key":"a","value":"b"}]}` | `422` | `{"code":"I18N_LOCALE_INVALID",…}` | `de` is not in `supportedLocales` |
| `{"locale":"fr","version":"2.0.0"}` | `422` | `{"code":"I18N_CATALOG_INVALID",…}` | An empty catalog is never published |

Defaults: namespace `app`, locale `fr`, version `1.0.0`. Publishing `1.1.0`
immediately changes what `GET /api/i18n/messages/welcome?locale=fr` returns.

### `GET /api/i18n/health`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"adapter":"memory","defaultLocale":"fr","mode":"single","capabilities":[…,"icu",…],"counts":{"locales":2,…}}` |

Module errors are mapped once in the controller (`moduleError`): the module
`code` is preserved and its `status` becomes the HTTP status. Envelope:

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

## Try it

```bash
curl -X POST http://localhost:5743/api/i18n/translate \
  -H 'content-type: application/json' \
  -d '{"key":"inbox","locale":"en","count":3}'
# {"key":"inbox","locale":"en","value":"You have 3 messages.","fallbackUsed":false,
#  "chain":["en","fr"],"source":"translation","missing":[]}

curl 'http://localhost:5743/api/i18n/messages/inbox?locale=fr&count=1'
# {"key":"inbox","locale":"fr","value":"Vous avez 1 message.",…}

# Strict mode: a plural without its variable is an error, not a literal "{count}"
curl -i 'http://localhost:5743/api/i18n/messages/inbox?locale=fr'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"I18N_VARIABLE_MISSING","statusCode":422,…}

curl 'http://localhost:5743/api/i18n/negotiate?acceptLanguage=de-DE,fr;q=0.4,en;q=0.9'
# {"locale":"en","matched":true,"requested":["de-DE","en","fr"],"reason":"exact",…}

curl -X POST http://localhost:5743/api/i18n/format \
  -H 'content-type: application/json' \
  -d '{"kind":"currency","value":1234.5,"locale":"fr"}'
# {"kind":"currency","locale":"fr","value":"1 234,50 €","format":"EUR"}

# Republishing an existing version with new content is a conflict
curl -i -X POST http://localhost:5743/api/i18n/publish \
  -H 'content-type: application/json' \
  -d '{"locale":"fr","version":"1.0.0","messages":[{"key":"extra","value":"Extra"}]}'
# HTTP/1.1 409 Conflict
# {"error":true,…,"code":"I18N_CATALOG_CONFLICT",…}
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from
  `raiton.config.ts` (prefix `/api`, port `5743`) and registers the OpenAPI
  plugin outside production.
- `source/controllers/i18n.controller.ts` — the HTTP surface. It maps module
  errors once (`moduleError`), defaults request fields, parses `?count=`, and
  keeps every translation, negotiation and publication rule in the kernel.
- `source/i18n/catalog.ts` — `ensureCatalog()` publishes the `fr` and `en`
  catalogs once per kernel (`WeakSet`). `beta` exists only in French on
  purpose, to make the `en → fr` chain visible.
- `tests/i18n.test.ts` — 22 integration tests through `Application.handle`
  with a fresh kernel per test. No port is opened.
- `raiton.config.ts` — `i18n.enabled: true`, `defaultLocale: "fr"`,
  `supportedLocales: ["fr","en"]` and `fallback: {fr: [], en: ["fr"]}`. Strict
  mode and `missing: "error"` are module defaults, not flags to opt into.
- `example.json` — catalogue metadata: title, description, features, tags,
  port and status.

## Key concepts

### The fallback chain is data, and it is exposed

`fallback: {en: ["fr"]}` produces the chain `["en","fr"]`. `translate()`
walks it, and the response reports the path (`chain`), the locale that
actually answered (`locale`), whether a fallback was used (`fallbackUsed`) and
where the value came from (`source: "translation"`). Support can diagnose a
missing translation from the response alone.

### Strict mode makes gaps loud

`strict: true` and `missing: "error"` are the module defaults: an unknown key
is `404 I18N_MESSAGE_NOT_FOUND`, and a plural rendered without `count` is
`422 I18N_VARIABLE_MISSING`. Neither silently echoes the key or `{count}`.

### Negotiation is ordered and explainable

`negotiate()` sorts header entries by descending q-value, tries each requested
tag (`en-US` → language `en`), then `preferred` from the caller, then the
default locale. The response says which step decided: `source: "preference"`,
`"header"` or `"default"`, with a `reason` such as `"exact"`,
`"language:en"` or `"unsupported"`.

### Overrides are scoped, not global

`overrides.declare()` binds a value to `tenantId + namespace + key + locale`.
Rendering the same key with and without the tenant (what `POST /overrides`
returns as `tenantValue` and `catalogValue`) proves the isolation:
`isolated: true`.

### Publications are versioned

A catalog version is immutable content. Republishing `1.0.0` with different
messages is `409 I18N_CATALOG_CONFLICT`; ship `1.1.0` instead. The response
tells you exactly what happened: `created`, `updated`, `translations` and
`warnings`.

### Formatting is one pipeline

`translations.format()` uses the same `Intl` machinery as `{amount, number,
…}` inside ICU messages, so a standalone formatted value and an interpolated
one can never disagree.

## Tests

```bash
bun run test
```

- **Translation** — ICU plural in `en`, `en → fr` fallback with chain and
  `fallbackUsed`.
- **Negotiation** — q-value ordering, unsupported tags skipped, preference over
  header, default fallback with `matched: false`.
- **Single messages** — provenance, singular and zero plurals via `?count=`,
  `422` missing variable, `422` non-numeric count, `404` unknown key.
- **Formatting** — `fr`/`en` numbers, percent, EUR/USD, `fr` short date,
  `422` unknown kind, non-numeric value and missing value.
- **Publication** — `409` conflict, `1.1.0` success with counts and
  retranslation, `422` unsupported locale, `422` empty catalog.
- **Overrides** — isolated tenant value, `422` blank value.
- **Inventory & health** — locales with chains, ICU validation, health.

## Useful commands

```bash
bun raiton i18n doctor
bun raiton i18n scan --json
bun raiton inspect --json
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `404 I18N_MESSAGE_NOT_FOUND` | The key is absent from the catalogs and strict mode forbids echoing it |
| `422 I18N_VARIABLE_MISSING` | The message uses `{count, plural, …}` but no `count` was supplied |
| `422 I18N_MESSAGE_INVALID` on `?count=` | The query parameter is not a finite number |
| `409 I18N_CATALOG_CONFLICT` | Same version, different messages; bump the version |
| `422 I18N_LOCALE_INVALID` | The locale is not listed in `supportedLocales` |
| `422 I18N_CATALOG_INVALID` | `messages` is empty |
| Values still show `{amount}` | The variable was not supplied; strict mode rejects it before rendering |

## Next steps

- [`20-knowledge`](../20-knowledge) — localized answers with citations.
- [`18-compliance`](../18-compliance) — localized consent and privacy notices.

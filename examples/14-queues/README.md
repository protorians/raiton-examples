# 14 — Queues

**English** | [Français](./README.fr.md)

Job queues with decorated processors, workers, retries, worker events and
operations routes. The default backend is **in-memory**: no Redis required.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5724`, global prefix `/api`

```bash
bun install            # from the repository root
bun run dev:queues     # from the repository root
# or
cd examples/14-queues && bun run dev
```

`raiton.config.ts` enables `bull` without a `connection`, so the manager selects
the memory backend, which implements the same contract as the BullMQ adapter.

## Processors

| Processor | Queue | Jobs | Events |
| --- | --- | --- | --- |
| `EmailProcessor` | `emails` (concurrency 2) | `send-welcome`, `send-receipt` | `completed`, `failed` |
| `ReportProcessor` | `reports` (concurrency 1) | `build-report` | `failed` |

`EmailProcessor` stores a fake email per job (`template` = `welcome` or
`receipt:<amount>`) and appends every worker event to `EmailService.eventLog()`
(newest first, capped at 100). `ReportProcessor` throws when the payload carries
`fail: true`, which is how retries and the `failed` state are demonstrated.

> **Beta workaround**: in the pinned beta, method decorators run before the class
> decorator that creates the metadata. A `static` block pre-seeds
> `QUEUE_PROCESSOR_METADATA` on the constructor and prototype before `@Process`.
> Remove it once the framework fixes the initialization order.

## HTTP contract

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| `POST` | `/api/signups` | `202` `{statusCode, data: {userId, email, name, job}}` | `400 SIGNUP_INVALID` |
| `POST` | `/api/receipts` | `202` `{statusCode, data: {id, name, queue, status}}` | `400 RECEIPT_INVALID` |
| `POST` | `/api/reports` | `202` `{statusCode, data: {id, name, queue, status}}` | — |
| `GET` | `/api/reports` | `200` `{reports: [...], failures: [...]}` | — |
| `GET` | `/api/queues` | `200` `{queues: [{name, config}]}` | — |
| `GET` | `/api/queues/health` | `200` `{status, enabled, running, backend, queues, processors}` | — |
| `GET` | `/api/queues/:name/counts` | `200` counts object | `404 QUEUE_NOT_FOUND` |
| `GET` | `/api/queues/:name/jobs?status=` | `200` `{jobs: [...]}` | `404 QUEUE_NOT_FOUND`, `400 QUEUE_STATUS_INVALID` |
| `GET` | `/api/queues/:name/jobs/:id` | `200` job | `404 QUEUE_NOT_FOUND`, `404 JOB_NOT_FOUND` |
| `POST` | `/api/queues/:name/jobs/:id/retry` | `200` `{retried: true, id}` | `404 JOB_NOT_FOUND`, `409 JOB_NOT_RETRYABLE` |
| `DELETE` | `/api/queues/:name/jobs/:id` | `200` `{removed: true, id}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/queues/:name/pause` | `200` `{paused: true}` | `404 QUEUE_NOT_FOUND` |
| `POST` | `/api/queues/:name/resume` | `200` `{paused: false}` | `404 QUEUE_NOT_FOUND` |
| `POST` | `/api/queues/:name/drain` | `200` `{drained: true, counts}` | `404 QUEUE_NOT_FOUND` |

Only `emails` and `reports` are known: any other `:name` answers
`404 QUEUE_NOT_FOUND`. Errors use the standard Raiton envelope
(`{statusCode, errorCode, message, …}`), never a 200 with an empty list.

### Payload validation

| Producer | Rule | Failure |
| --- | --- | --- |
| `POST /signups` | `email` matches `x@y.z`, `name` is 2–80 chars (both trimmed) | `400 SIGNUP_INVALID`, nothing enqueued |
| `POST /receipts` | `email` non-empty, `amount` finite and `> 0` (numbers or numeric strings) | `400 RECEIPT_INVALID`, nothing enqueued |
| `GET /queues/:name/jobs` | `status` is one of `waiting`, `delayed`, `active`, `completed`, `failed`, `paused`, `stalled`, `unknown`; empty means “no filter” | `400 QUEUE_STATUS_INVALID` |

### Job shape

```json
{
  "id": "welcome:2f0c…",
  "name": "send-welcome",
  "queue": "emails",
  "data": {"userId": "2f0c…", "email": "ada@example.com", "name": "Ada"},
  "status": "completed",
  "progress": 100,
  "attemptsMade": 1,
  "timestamp": 1767225600000,
  "opts": {"jobId": "welcome:2f0c…", "attempts": 3, "backoff": {"type": "fixed", "delay": 50}},
  "returnValue": {"emailId": "…", "userId": "2f0c…"}
}
```

Counts always expose the same keys: `waiting`, `delayed`, `active`, `completed`,
`failed`, `paused`, `stalled`.

## Job options used here

| Producer | `jobId` | `attempts` | `backoff` | `metadata` |
| --- | --- | --- | --- | --- |
| `SignupService` | `welcome:<userId>` | `3` | fixed 50 ms | `{source: "signup"}` |
| `ReceiptsController` | `receipt:<userId>` | `2` | fixed 10 ms | — |
| `ReportsQueueController` | generated | `2` | fixed 10 ms | — |

A stable `jobId` makes producers idempotent: re-posting the same user returns the
existing job (even completed) and the worker is not invoked again. For a failing
job, `attempts: 2` means the first run plus two retries, so `attemptsMade` ends at
`3` before `status` becomes `failed`.

## Try it

```bash
# Signup: immediate 202, email processed in the background
curl -X POST http://localhost:5724/api/signups \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada"}'

# Observe counts, filtered jobs and one job detail
curl http://localhost:5724/api/queues/emails/counts
curl 'http://localhost:5724/api/queues/emails/jobs?status=completed'
curl 'http://localhost:5724/api/queues/emails/jobs?status=done'   # 400 QUEUE_STATUS_INVALID

# Idempotent receipt
curl -X POST http://localhost:5724/api/receipts \
  -H 'content-type: application/json' \
  -d '{"userId":"user_1","email":"ada@example.com","amount":42.5}'

# Job that fails, then is retried
curl -X POST http://localhost:5724/api/reports \
  -H 'content-type: application/json' \
  -d '{"userId":"user_42","fail":true}'
curl http://localhost:5724/api/reports
curl -X POST http://localhost:5724/api/queues/reports/jobs/<id>/retry
```

## What this example shows

| File | Role |
| --- | --- |
| `source/jobs/job.types.ts` | Payloads `WelcomeEmailPayload`, `ReceiptEmailPayload`, `ReportPayload` and `SignupInput` |
| `source/jobs/signup.service.ts` | `SignupService`: `@InjectQueue("emails")`, `signup()` adds `send-welcome` with a stable `jobId` and logs `enqueued` |
| `source/jobs/email.service.ts` | `EmailService`: `send`, `record`, `sent`, `eventLog`, `clear` — fake transport capped at 100 entries |
| `source/jobs/report.service.ts` | `ReportService`: `generate`, `recordFailure`, `list`, `failureLog`, `clear` — capped at 50 entries |
| `source/processors/email.processor.ts` | `@Processor` / `@Process` / `@OnWorkerEvent` for `welcome` and `receipt` templates |
| `source/processors/report.processor.ts` | `build-report`, throwing on `fail` and recording failures |
| `source/controllers/signups.controller.ts` | Producer + input validation (`SIGNUP_INVALID`) |
| `source/controllers/receipts.controller.ts` | Idempotent producer (`receipt:<userId>`) |
| `source/controllers/queues.controller.ts` | `QueuesController` (list, health, counts, jobs, status filter, retry, delete, drain, pause, resume) and `ReportsQueueController` |
| `source/main.ts` | Bootstraps the `Application`; workers start with `QueueManager` |
| `tests/queues.test.ts` | 21 integration tests against the real manager on the memory backend |

`QueueManager.current` exposes `service`, `counts`, `list`, `getJob`, `pause`,
`resume`, `drain`, `queueConfig`, `health`. Processors and workers are discovered
by the scanner (`*.processor.ts`) and stopped cleanly at shutdown.

## Redis / BullMQ backend

Add a connection to switch backends:

```ts
bull: {
  enabled: true,
  connection: {urlEnv: "REDIS_URL"},
  queues: {emails: {concurrency: 5}, reports: {concurrency: 1}},
}
```

BullMQ is loaded lazily, only when a connection is configured. The memory
backend remains the default in development and tests.

## CLI

```bash
bun raiton queue list
bun raiton queue counts emails
bun raiton queue inspect emails --status failed
bun raiton queue retry emails <id> --yes
bun raiton queue drain emails --yes
bun raiton queue work
```

## Tests

```bash
bun run test
```

Tests start the real `QueueManager` on the memory backend, then check:

- processor metadata (jobs, events, queue) and job options;
- worker completion (`attemptsMade`, `progress`, `returnValue`, event log order);
- retries then `failed` with `attemptsMade` and `failedReason`;
- queue list/config, health payload, counts keys, status filter and
  `QUEUE_STATUS_INVALID`;
- job detail (waiting state, payload, cross-queue lookup → `404`);
- signup and receipt producers, exact response shape, dedupe by `jobId`, distinct
  jobs per user, validation failures enqueueing nothing;
- report success (`failures` empty) and failure (`jobId` + reason);
- retry (`200`, then `409 JOB_NOT_RETRYABLE`, `404` for unknown), delete twice,
  pause/resume/drain.

The manager is stopped at the end of the file: no timers or workers leak.

## Next steps

- [15-cqrs](../15-cqrs) — commands and queries with the same async execution idea
- [10-scheduler](../10-scheduler) — deferred/recurring work with cron expressions
- [01-hello-world](../01-hello-world) — the minimal `Application`

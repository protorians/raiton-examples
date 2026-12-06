# 10 — Scheduler

**English** | [Français](./README.fr.md)

Scheduled jobs and named tasks: cron, interval, timeout, in-memory queue, HTTP
producer, `consume` worker and hot control.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5720`, global prefix `/api`

## Run the example

```bash
bun run dev:scheduler
```

Server: **http://localhost:5720**, prefix `/api`.

The scheduler starts automatically once the HTTP server is listening. The
default backend is an **in-memory queue**: no Redis or RabbitMQ required.

## Declared jobs

`source/schedulers/maintenance.scheduler.ts` declares one artifact discovered at
boot:

| Decorator | Name | Trigger |
| --- | --- | --- |
| `@Cron("0 3 * * *")` | `maintenance:daily-cleanup` | Every day at 03:00, `Europe/Paris` |
| `@Every("30s", {immediate: true})` | `maintenance:heartbeat` | Immediately, then every 30 s |
| `@Timeout("10s")` | `maintenance:warmup` | Once, 10 s after start |
| `@Task("reports:generate")` | `reports:generate` | On demand or through the `reports` queue |

The task is declared with:

```ts
@Task("reports:generate", {
  queue: "reports",
  consume: true,
  concurrency: 2,
  retries: 2,
  retryDelay: 100,
  timeout: 5_000,
})
```

`consume: true` starts an in-process worker. `SchedulerManager.enqueue` pushes a
message onto the queue; `dispatch` executes the handler directly.

## HTTP contract

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| `POST` | `/api/reports` | `202` `{data: {id, name, queue, trigger, scheduledAt}}` | `400 INVALID_REPORT_FORMAT` |
| `POST` | `/api/reports/run` | `201` `{data: report}` (synchronous dispatch) | `400 INVALID_REPORT_FORMAT` |
| `GET` | `/api/reports` | `200` `{reports}`, newest first, capped at 50 | — |
| `GET` | `/api/reports/runs` | `200` `{runs, total, filter}`, newest first, capped at 100 | `400 INVALID_RUN_LIMIT` |
| `GET` | `/api/reports/:id` | `200` report | `404 REPORT_NOT_FOUND` |
| `DELETE` | `/api/reports/:id` | `200` `{deleted: true, id}` | `404 REPORT_NOT_FOUND` |
| `GET` | `/api/scheduler/jobs` | `200` `{jobs: [...]}` | — |
| `GET` | `/api/scheduler/jobs/:name` | `200` job state | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/pause` | `200` `{paused: true, job}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/resume` | `200` `{paused: false, job}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/trigger` | `200` `{job, result}` (`result: null` for a void handler) | `400 INVALID_REPORT_FORMAT`, `404 JOB_NOT_FOUND` |
| `DELETE` | `/api/scheduler/jobs/:name` | `200` `{cancelled: true, name, job: null}` | `404 JOB_NOT_FOUND` |

### Job state

`GET /api/scheduler/jobs/:name` returns the manager snapshot; a job that never
ran omits `lastRun` / `lastError`:

```json
{
  "name": "reports:generate",
  "type": "task",
  "queue": "reports",
  "running": 0,
  "runCount": 0,
  "failCount": 0,
  "paused": false,
  "enabled": true
}
```

| Field | Meaning |
| --- | --- |
| `type` | `cron`, `interval`, `timeout` or `task` |
| `queue` | Logical queue (job-level, or `default`) |
| `running` | In-flight executions |
| `runCount` | Incremented once per execution attempt series |
| `failCount` | Incremented when the series ends in failure |
| `paused` / `enabled` | `pause` sets `paused` and keeps `enabled: true`; `cancel` removes the job |
| `lastRun` / `nextRun` | Dates (ISO strings over real HTTP); absent until relevant |

### Run journal filtering

`GET /api/reports/runs` accepts two query parameters:

| Parameter | Rule | Failure |
| --- | --- | --- |
| `job` | Optional job name; blank/whitespace is ignored (no filter) | — |
| `limit` | Integer `1..100`; caps the page | `400 INVALID_RUN_LIMIT` (`limit doit être un entier entre 1 et 100`) |

`total` counts every entry matching `job` **before** `limit`, so a client can tell
that more runs exist. `filter` echoes the applied job filter or `null`.

### Edge cases

| Situation | Observed behaviour |
| --- | --- |
| Unknown `format` | `400 INVALID_REPORT_FORMAT` on enqueue, run and trigger; nothing is stored or queued |
| Enqueued task | `trigger: "task"`, `queue: "reports"`; the worker stores the report with the invocation id as `taskId` |
| `POST /reports/run` | Synchronous `dispatch`, `201` with the report; `runCount` increments |
| Concurrent dispatch of a running task | `singleton` is the default: the second call resolves to `undefined` and does not increment `runCount` |
| Failing task | Retried `retries` times, then the error is rethrown; `runCount: 1`, `failCount: 1`, `lastError` set, job still enabled |
| Pause | Stops the trigger, keeps the registration (`enabled: true`) |
| Cancel | Removes the job: `404` on the next lookup, second DELETE or trigger |
| `trigger` on a void job | `result: null` in the response |
| Storage caps | 50 reports and 100 run entries, oldest evicted first |

## Try it

```bash
BASE=http://localhost:5720/api

# Enqueue (202) then observe the worker
curl -s -X POST $BASE/reports -H 'content-type: application/json' -d '{"format":"detail"}'
curl -s $BASE/reports
curl -s $BASE/reports/runs

# Synchronous generation (201)
curl -s -X POST $BASE/reports/run -H 'content-type: application/json' -d '{"format":"summary"}'

# Filter and cap the journal
curl -s "$BASE/reports/runs?job=reports:generate&limit=1"
# → {"runs":[…],"total":2,"filter":"reports:generate"}

# Job control
curl -s $BASE/scheduler/jobs
curl -s $BASE/scheduler/jobs/reports:generate
curl -s -X POST $BASE/scheduler/jobs/reports:generate/pause
curl -s -X POST $BASE/scheduler/jobs/reports:generate/resume
curl -s -X POST $BASE/scheduler/jobs/reports:generate/trigger \
  -H 'content-type: application/json' -d '{"format":"detail"}'
curl -s -X DELETE $BASE/scheduler/jobs/maintenance:warmup
# → {"cancelled":true,"name":"maintenance:warmup","job":null}
```

After a few milliseconds the report appears in `/api/reports/runs` with
`trigger: "task"` and the job id.

## What this example shows

| File | Role |
| --- | --- |
| `source/schedulers/maintenance.scheduler.ts` | `@Scheduler` artifact with `@Cron`, `@Every`, `@Timeout` and `@Task` (`consume`, `concurrency`, `retries`, `retryDelay`, `timeout`) |
| `source/reports/reports.service.ts` | In-memory singleton: `generate`, `find`, `remove`, `list`, `recordRun`, `runLog`, `clear` (caps 50 / 100) |
| `source/reports/report.types.ts` | `ReportFormat`, `Report`, `RunEntry` |
| `source/controllers/scheduler.controller.ts` | `ReportsController` (enqueue, run, list, filtered runs, get, delete) and `SchedulerController` (jobs, pause, resume, trigger, cancel); `readFormat`, `readLimit`, `readFilter` |
| `source/main.ts` | Bootstraps the `Application`; the scheduler starts with the runtime |
| `tests/scheduler.test.ts` | 13 tests over `SchedulerManager` and `Application.handle` |

Key points:

- `@Scheduler()`: artifact class `*.scheduler.ts` registered by the scanner.
- `@Cron`, `@Every`, `@Timeout`, `@Task`: the four trigger modes.
- `immediate: true` on `@Every`: first run at startup.
- Named task dispatchable (`dispatch`) or consumed from a queue
  (`enqueue` + `consume`).
- `retries`, `retryDelay`, `timeout`, `concurrency`: execution options.
- `SchedulerManager`: inspection (`getJobs`, `getJob`, `has`) and control
  (`pause`, `resume`, `trigger`, `cancel`).
- Injection: the scheduler resolves `ReportsService` like any service, and the
  HTTP controllers share the same singleton.
- `TaskContextInterface`: `id`, `name`, `queue`, `payload`, `trigger`,
  `attempt`, dates and a reference to the scheduler.

## Configuration and backends

The default configuration is enough for the example:

```ts
SchedulerManager.current.configure({
  enabled: true,
  timezone: "UTC",
  defaultQueue: "default",
  maxConcurrentJobs: 100,
})
```

For a durable backend, register it and map the queue:

```ts
SchedulerManager.current.registerBackend("redis", new RedisQueueBackend({
  url: process.env.RAITON_REDIS_URL!,
}))
SchedulerManager.current.mapQueue("reports", "redis")
```

The `redis` and `amqplib` packages are only loaded on first connection. The
memory queue is **process-local**: a restart loses pending messages. A worker
without HTTP can run with `bun raiton start --worker` in a dedicated deployment.

## Tests

```bash
bun run test
```

The tests compile the scheduler and use `SchedulerManager` directly:

| Test | What it pins |
| --- | --- |
| Metadata | the four jobs with type, cron, interval, delay and queue |
| `dispatch` | direct execution without a server, report and run entry |
| `enqueue` + worker | consumed after `start()`, `taskId` correlation |
| Interval / cron | immediate heartbeat, `nextRun` dates, cron not run |
| Retry success | two failures then success: `runCount: 1`, `failCount: 0` |
| Job state shape | exact snapshot, pause keeps `enabled`, `lastRun` after a dispatch |
| Cancel | `{cancelled, name, job: null}`, `404` afterwards, absent from the listing |
| Run filtering | `job`, `limit`, `total` before limit, blank filter ignored, `400 INVALID_RUN_LIMIT` for `0`, `101`, `abc`, `1.5` |
| Singleton | the second concurrent dispatch resolves to `undefined`, `runCount: 1` |
| Failure | error rethrown after 2 attempts, `failCount: 1`, `lastError` set |
| HTTP queue and control | enqueue `202`, list, pause/resume, trigger, `404 JOB_NOT_FOUND` |
| Trigger payload | body forwarded, invalid format `400` |
| Report CRUD | format validation, get, delete, `404 REPORT_NOT_FOUND` |

The scheduler is stopped and its jobs cancelled after each test so no timer or
consumer stays active.

## Next steps

- [`11-plugins`](../11-plugins): plugin scopes, hooks and middleware.
- [`09-events`](../09-events): versioned event contracts and subscribers.
- [`14-queues`](../14-queues): dedicated job queues with processors.

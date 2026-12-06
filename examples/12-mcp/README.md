# 12 — MCP

**English** | [Français](./README.fr.md)

A **Model Context Protocol** server exposed over Streamable HTTP: JSON-RPC tools,
prompts, resources, resource templates, scopes, default-deny destructive tools
and per-call audit logging.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5722`, global prefix `/api`
- Endpoint: `POST /api/mcp` (JSON-RPC) and `GET /api/mcp` (session handshake)

```bash
bun install            # from the repository root
bun run dev:mcp        # from the repository root
# or
cd examples/12-mcp && bun run dev
```

`source/mcp/catalog.mcp.ts` is a `*.mcp.ts` artifact: the scanner registers the
server and mounts the POST (`path: "/mcp"`) and GET routes. Nothing is wired by
hand in `source/main.ts`. In tests, `mcpPlugin({path: "/mcp", enableGet: true})`
mounts the same endpoint on an in-memory `Application`.

## HTTP transport

| Method | Path | Body | Statuses | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/mcp` | JSON-RPC object or batch array | `200`, `202`, `406` | Body that is not JSON-RPC → `200` with `-32700` |
| `GET` | `/api/mcp` | — | `200` | Handshake: `{status: "connected", sessionId}` |

Every response carries an `mcp-session-id` header. A client may send its own
`mcp-session-id` and the server echoes it back; otherwise a new id is generated.

| Situation | Status | Body |
| --- | --- | --- |
| Successful request | `200` | `{jsonrpc, id, result}` |
| Batch of requests | `200` | array of responses, one per request, in order |
| Notification (no `id`) | `202` | empty string `""` |
| Unsupported `protocolVersion` | `406` | `{error: {code: -32600, …}}` |
| Not a JSON-RPC envelope | `200` | `{error: {code: -32700, message: "Invalid JSON-RPC request"}}` |

## Protocol operations

| Method | Params | Result |
| --- | --- | --- |
| `initialize` | `protocolVersion` | `protocolVersion`, `serverInfo`, `capabilities`, `instructions` |
| `ping` | — | `{}` |
| `tools/list` | — | `{tools: [{name, description, inputSchema, annotations}]}` |
| `tools/call` | `{name, arguments}` | tool result envelope (see below) |
| `prompts/list` | — | `{prompts: [{name, description, arguments}]}` |
| `prompts/get` | `{name, arguments}` | `{messages: [{role, content: {type: "text", text}}]}` |
| `resources/list` | — | `{resources: [{uri, name, description, mimeType}]}` |
| `resources/templates/list` | — | `{resourceTemplates: [{uriTemplate, name, description, mimeType}]}` |
| `resources/read` | `{uri}` | `{contents: [{uri, mimeType, text}]}` |
| `notifications/initialized` | — | no response, status `202` |

`initialize` declares `{tools: {listChanged: false}, prompts: {listChanged: false},
resources: {subscribe: false, listChanged: false}}` and echoes the negotiated
version. The supported versions are `2024-11-05` (default), `2025-03-26`,
`2025-06-18` and `2025-11-25`; anything else is rejected with `406`.

### JSON-RPC error codes

| Code | Meaning | Example |
| --- | --- | --- |
| `-32700` | Not a JSON-RPC envelope | body without `method` |
| `-32600` | Unsupported protocol version | `initialize` with `1999-01-01` (`406`) |
| `-32601` | Unknown method, tool, prompt or resource | `Method not found: foo` |
| `-32602` | Missing required parameter | `Tool name required`, `Resource URI required` |
| `-32603` | Unhandled internal error | handler crash |

## Tools

| Tool | Arguments (`inputSchema`) | Scopes | Annotations |
| --- | --- | --- | --- |
| `search_products` | `query` string, 1–80 chars, required · `limit` integer, 1–20, optional | — | `readOnlyHint: true` |
| `get_product` | `id` string, required | — | `readOnlyHint: true` |
| `add_stock` | `id` string, required · `amount` number `> 0`, required | `catalog:write` | `idempotentHint: true` |
| `delete_product` | `id` string, required | — | `destructiveHint: true` — **hidden by default** |

`search_products` and `add_stock` publish an explicit TypeBox `inputSchema`
(title `SearchProductsInput` / `AddStockInput`). That contract is authoritative:
it is returned verbatim by `tools/list` and arguments are validated against it
**before** the handler runs. `get_product` and `delete_product` publish a schema
derived from their `@McpArg` declarations.

### Tool result envelope

Success (`isError: false`), with `structuredContent` mirrored as JSON text:

```json
{
  "content": [{"type": "text", "text": "{\"items\":[…],\"count\":1}"}],
  "structuredContent": {"items": [{"id": "p-keyboard", "name": "Clavier mécanique", "price": 129.9, "stock": 12}], "count": 1},
  "isError": false
}
```

Failure — validation (`MCP_INVALID_ARGUMENTS`) or scope (`MCP_FORBIDDEN`). Note
the stable `code`, the machine-readable `details`, and the offending `schema`:

```json
{
  "content": [{"type": "text", "text": "Invalid arguments for tool: search_products"}],
  "structuredContent": {
    "error": true,
    "code": "MCP_INVALID_ARGUMENTS",
    "message": "Invalid arguments for tool: search_products",
    "details": [{"path": "limit", "code": "invalid_number", "expected": "integer (>= 1, <= 20)", "received": "21", "message": "Expected integer to be less or equal to 20"}],
    "schema": {"title": "SearchProductsInput", "type": "object", "required": ["query"], "properties": {"…": "…"}}
  },
  "isError": true
}
```

A handler that throws produces a text-only error — no `structuredContent`:

```json
{"content": [{"type": "text", "text": "Error: Produit introuvable : ghost"}], "isError": true}
```

## Prompts, resources and templates

| Kind | Name | Arguments | Content |
| --- | --- | --- | --- |
| Prompt | `product-brief` | `id` (required) | French product brief: name, id, price, stock |
| Resource | `catalog://summary` | — | `{products: 3, units: 18, value: 4152.8}` |
| Template | `product://{id}` | `id` | The product, or `{id, error: "not found"}` |

## Try it

```bash
# Initialize
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'

# List tools (delete_product stays hidden)
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# Call a read-only tool
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_products","arguments":{"query":"clavier","limit":3}}}'

# Scope-protected tool: without the header, the call is refused and stock is untouched
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -H 'x-mcp-scopes: catalog:write' \
  -H 'x-mcp-actor: demo-agent' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"add_stock","arguments":{"id":"p-keyboard","amount":3}}}'

# Resource and template
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"catalog://summary"}}'
curl -s http://localhost:5722/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"product://p-monitor"}}'

# Session handshake
curl -si http://localhost:5722/api/mcp | head -5
```

## What this example shows

| File | Role |
| --- | --- |
| `source/catalog/product.types.ts` | `Product` shape: `id`, `name`, `price`, `stock` |
| `source/catalog/catalog.service.ts` | `CatalogService` (singleton): `search`, `get`, `addStock`, `remove`, `summary`, `reset`; exports `SEARCH_DEFAULT_LIMIT` (5) and `SEARCH_MAX_LIMIT` (20) |
| `source/mcp/catalog.mcp.ts` | `@McpServer` + `@McpTool` / `@McpPrompt` / `@McpResource` / `@McpResourceTemplate` declarations and the TypeBox `inputSchema` contracts |
| `source/main.ts` | Bootstraps the `Application`; no MCP route is declared by hand |
| `tests/mcp.test.ts` | 27 integration tests over `Application.handle` with a `MockReply` |

The service keeps the catalog in memory: 3 products (`p-keyboard` 129.9 × 12,
`p-monitor` 349 × 4, `p-desk` 599 × 2), so `summary()` always reports `18` units
and `4152.8` of stock value. `search()` is case-insensitive, matches both `name`
and `id`, sorts by name with `localeCompare`, defaults to 5 results and clamps
`limit` to `[1, 20]`. `addStock()` rejects a non-finite or non-positive amount and
never goes below zero.

## Safety

- **Default-deny destructive tools.** `delete_product` carries
  `annotations.destructiveHint: true`. It is absent from `tools/list` and calling
  it returns `-32601 Tool not found` until `mcp.exposeDestructive` is enabled in
  `raiton.config.ts` (or `RaitonConfig.current.set("mcp", {exposeDestructive: true})`
  in tests).
- **Scopes.** `add_stock` requires `catalog:write`, read from `x-mcp-scopes`
  (HTTP) or the stdio transport context. Without it the call returns
  `MCP_FORBIDDEN` with `details.required` and mutates nothing.
- **Validation before side effects.** Arguments are checked against the published
  `inputSchema`; `limit: 0`, `limit: 21` or a negative `amount` never reach a
  handler.
- **Rate limiting.** `mcp.rateLimitPerMinute` (120 here) bounds calls per tool and
  answers `MCP_RATE_LIMITED`.
- **Audit.** Each call logs `[mcp:audit]` (server, tool, actor, transport,
  duration, success) without leaking payloads.

## CLI

```bash
bun raiton mcp list
bun raiton mcp inspect catalog
bun raiton mcp test catalog.search_products --args '{"query":"clavier"}'
bun raiton mcp serve catalog --stdio
bun raiton mcp serve catalog --http --port 5722 --token demo
bun raiton mcp conformance catalog --json
```

`serve --stdio` lets a local client launch the same server as a subprocess;
`conformance` runs the same suite on both transports.

## Client integration

Declare the HTTP endpoint `http://localhost:5722/api/mcp` in your client
(Claude Desktop, IDE, agent), or the stdio transport:

```json
{
  "mcpServers": {
    "catalog": {
      "command": "bun",
      "args": ["raiton", "mcp", "serve", "catalog", "--stdio"],
      "cwd": "examples/12-mcp"
    }
  }
}
```

## Tests

```bash
bun run test
```

The suite mounts `mcpPlugin` on an in-memory `Application` (no port) and covers:

- decorator metadata: server identity, tool names, scopes, annotations;
- `initialize` capabilities and version echo, unsupported version → `406`;
- `ping`, invalid envelope → `-32700`, notification → `202` + `""`, batches;
- `tools/list` order, hidden destructive tool, published `inputSchema` bounds;
- `tools/call`: exact payloads, case-insensitive search, name sorting, default
  and explicit limits, `MCP_INVALID_ARGUMENTS` for `limit`/`amount`/missing args,
  `MCP_FORBIDDEN` without scope, `add_stock` with scope, throw → text-only error;
- `delete_product` refused when hidden, exposed through `RaitonConfig`;
- unknown tool → `-32601`, missing tool name → `-32602`;
- prompts (exact text, unknown prompt), resources (`catalog://summary` numbers),
  template resolution (`product://ghost`), unknown URI and missing URI;
- `GET /api/mcp` handshake, session id generation and echo.

## Next steps

- [13-graphql](../13-graphql) — another protocol surface over the same services
- [11-plugins](../11-plugins) — how a plugin such as `mcpPlugin` mounts routes
- [01-hello-world](../01-hello-world) — the minimal `Application`

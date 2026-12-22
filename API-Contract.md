# API Contract

The shared handler serves the same paths in Express and EdgeOne. GET routes take
no request body or documented query parameters. Lexora POST requests send JSON
with `Content-Type: application/json`. Error responses from the shared handler
use `{ error: string }`.

| Method and path | Success | Route-specific errors |
| --- | --- | --- |
| `GET /api/health` | 200 · `HealthResponse` | |
| `GET /api/neuro-feed` | 200 · `NeuroFeedResponse` | 502 |
| `GET /api/ai-news` | 200 · `NewsItem[]` | 502 |
| `GET /api/ai-hot-topics` | 200 · `HotTopicItem[]` | 502 |
| `GET /api/blogs` | 200 · `BlogPost[]` | 500, 502 |
| `POST /api/lexora/explain` | 200 · `ExplainResponse` | 400, 403, 413, 429, 500, 502 |
| `POST /api/lexora/tutor` | 200 · `TutorResponse` | 400, 403, 413, 429, 500, 502 |
| `POST /api/content-studio/generate` | | 410 · Content Studio moved to a separate service |
| `GET /api/reader/hifi/ticket` | 200 · `HiFiTicketResponse` | 401, 403, 429, 503 |

The legacy Content Studio route takes no input at the handler and returns
`{ error: "Content Studio 已迁移至独立服务。" }`.

## GET response types

```ts
interface HealthResponse {
  ok: true;
  runtime: string;
  timestamp: string; // ISO 8601
}

interface NeuroFeedResponse {
  items: NeuroFeedItem[];
  sources: NeuroFeedSource[];
  fetchedAt: string;
}

interface NeuroFeedItem {
  id: string;
  kind: 'paper';
  title: string;
  source: string;
  link: string;
  time: string;
  summary: string;
  doi?: string;
  preprint?: boolean;
}

interface NeuroFeedSource {
  id: string;
  name: string;
  kind: 'paper';
  status: 'ready' | 'error' | 'stale';
  updatedAt?: string;
}

interface NewsItem {
  id: string;
  title: string;
  source: string;
  link: string;
  time: string;
  category: 'ai-models' | 'ai-products' | 'industry' | 'paper' | 'tip' | 'other';
  summary: string;
  avatar?: string;
}

interface HotTopicItem {
  id: string;
  title: string;
  source: string;
  link: string;
  aihotLink: string;
  time: string;
  sourceCount: number;
  signalCount: number;
  sourceNames: string[];
  avatar?: string;
}

interface BlogPost {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  content: string;
  userId: string;
  userName: string;
  createdAt: string;
  updatedAt: string;
}
```

Health reports the serving runtime, such as `express` or `edgeone`. Neuro feed
clients should check source statuses even on 200. The news endpoints load their
upstream feeds on demand. Optional avatars point directly to HTTPS URLs on
`unavatar.io`. Blogs are queried in descending creation order with a limit of
100 upstream rows and normalized before return.

## Lexora request and response types

```ts
interface ExplainRequest {
  query: string;
}

interface ExplainResponse {
  id: string;
  domain: string;
  english: string;
  chinese: string;
  pronunciation: string;
  conciseDefinition: string;
  deepExplanation: string[];
  learningState: 'new';
  relations: Array<{
    id: string;
    english: string;
    chinese: string;
    type: 'prerequisite' | 'current' | 'derived' | 'analogy';
  }>;
}

interface TutorRequest {
  question: string;
  conceptEnglish?: string;
  conceptChinese?: string;
  conciseDefinition?: string;
}

interface TutorResponse {
  answer: string; // Markdown
}
```

The handler limits request bodies to 32 KiB of UTF-8. Queries and questions
must be nonempty after trimming and are limited to 2,000 UTF-16 code units
before trimming. Optional tutor context defaults to empty strings. Each
concept name accepts up to 200 code units and the definition accepts up to
600. Express can reject oversized or malformed JSON before dispatching it
to the handler, including on other API paths.

## Status codes

| Status | Meaning |
| --- | --- |
| 200 OK | JSON response as listed above. |
| 204 No Content | `OPTIONS` on a known path, subject to Lexora origin validation. Returns an empty body and `Allow`. |
| 400 Bad Request | Malformed JSON or invalid Lexora fields. |
| 403 Forbidden | Lexora origin check failed on POST or preflight. |
| 404 Not Found | Unknown API path. |
| 405 Method Not Allowed | Wrong method for a known path. `Allow` lists the supported method and `OPTIONS`. |
| 410 Gone | Legacy Content Studio endpoint. |
| 413 Content Too Large | Request body exceeds the size limit. |
| 429 Too Many Requests | Lexora rate limit exceeded. `Retry-After` gives the wait in seconds. |
| 500 Internal Server Error | Required Supabase settings or the DeepSeek API key are missing. |
| 502 Bad Gateway | The route's upstream request, parsing, or response validation failed. |

## Caching

The default `Cache-Control` is `no-store`, including for errors, preflight,
health, and Lexora responses. The following overrides apply to 200 responses.

| Route and condition | `Cache-Control` |
| --- | --- |
| Neuro feed, all sources ready | `public, s-maxage=300, max-age=60, stale-while-revalidate=300, stale-if-error=86400` |
| AI news, fresh | `public, s-maxage=60, max-age=60, stale-while-revalidate=300, stale-if-error=86400` |
| AI hot topics, fresh | `public, s-maxage=300, max-age=300, stale-while-revalidate=300, stale-if-error=86400` |
| Either AI feed, serving stale data | `public, max-age=30, stale-while-revalidate=300, stale-if-error=86400` |
| Blogs | `public, s-maxage=300, max-age=60, stale-while-revalidate=600` |

Both AI feeds return `X-Response-Time` in milliseconds on success. Their
in-memory cache keeps data fresh for five minutes and can serve it for up
to 24 more hours after an upstream error, with `X-Cache: STALE`. Lexora explain
uses an in-memory cache for one hour keyed by the normalized query. It returns
`X-Cache: HIT` on a hit and still uses `Cache-Control: no-store`.

## Origin checks, CORS, and rate limiting

Lexora accepts requests without an `Origin` header, recognized same-origin
requests (including supported proxy Host and protocol headers), and exact HTTP(S)
origins in the comma-separated `ALLOWED_ORIGINS` setting. Other origins receive
403 on Lexora POST and OPTIONS.

For a permitted origin on a known path, preflight echoes
`Access-Control-Allow-Origin`, sets `Vary: Origin`, advertises the route method
and `OPTIONS` in `Access-Control-Allow-Methods`, and allows `Content-Type`.
The shared handler adds these CORS headers only to preflight responses, so a
deployment needs response CORS headers to let cross-origin browser clients
read actual responses.

Lexora shares a sliding limit of 20 POST requests per IP per 10 minutes across
explain and tutor, per running handler instance. Allowed-origin requests
that reach the limit check count even if body validation fails or the response
comes from the explain cache. IP resolution uses the first available value from
`EO-Connecting-IP`, `CF-Connecting-IP`, `X-Real-IP`, `X-Forwarded-For`, and then
the runtime's client IP. Requests without an available IP share an unknown bucket.

## Removed endpoints

`GET /api/link-metadata` and `GET /api/avatar` were removed and return 404.

## Paper Reader high-fidelity ticket

`GET /api/reader/hifi/ticket` requires an unlocked Paper Reader session cookie
(`ts_reader_session`) and an allowed origin (checked on both `GET` and
`OPTIONS`). It mints a short-lived (2 hour) HMAC-SHA256 bearer ticket so the
browser can upload and download PDFs directly against the self-hosted BabelDOC
worker without passing multi-megabyte files through the serverless API.

```ts
interface HiFiTicketResponse {
  workerUrl: string; // normalized HIFI_WORKER_URL (no trailing slash)
  ticket: string;    // v1.<expiresAtMs>.<nonce>.<base64url-hmac-sha256>
  expiresAt: number; // Unix epoch milliseconds
}
```

Returns `401` when the reader session is locked, `403` when `Origin` is not
allowed, `429` when rate-limited, and `503` when `HIFI_WORKER_URL` or a usable
`HIFI_WORKER_SECRET` (>= 32 chars) is not configured. Responses use
`Cache-Control: private, no-store`.

## Blog authorization

Blog reads are public. `GET /api/blogs` uses the configured Supabase anonymous
key to read the `blogs` table. Blog inserts, updates, and deletes go through
Supabase and require an authenticated JWT with
`app_metadata.role === 'admin'`. Supabase Row Level Security enforces that
requirement. The browser's admin gate controls the interface only.

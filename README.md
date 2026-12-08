# Adaptive AI Mock Interview System

A full-stack mock interview application built with Next.js App Router, TypeScript, Gemini, and MongoDB Atlas. It creates separate interview sessions, generates role-specific questions, evaluates answers, adapts difficulty, and produces a final report. A small browser UI demonstrates the flow.

## Assessment fit

The project implements the core interview workflow requested in the assessment: Gemini question generation from skills, target role, and difficulty; answer evaluation across correctness, depth, and relevance; adaptive follow-up questions; MongoDB-backed session state; and a final report. It also includes a sample transcript, focused adaptive-logic tests, API documentation, and a concurrent health-route simulation.

**The 500-concurrent-interview target is an architecture and capacity-planning goal, not a measured result.** The included load simulation exercises `/api/health` only. It does not call Gemini, exercise complete interview sessions, or establish that the current deployment can serve 500 concurrent interviews. No 500-user capacity claim is made without an end-to-end test under a known deployment configuration and approved Gemini quota.

## Implemented features

- Gemini generates an opening question from the candidate's target role, skills, and selected difficulty.
- Gemini evaluates each answer for correctness, depth, and relevance, returning scores, feedback, strengths, and improvement points.
- Scores adapt the next question's difficulty: 80 or higher moves up one level, below 50 moves down one level, and other scores keep the current level. The follow-up prompt also receives the preceding question, answer, score, and adjusted difficulty.
- MongoDB Atlas stores each session, its questions and answers, evaluations, status, and report data. Sessions use separate UUIDs.
- A short MongoDB processing lease helps prevent two simultaneous submissions from evaluating the same current question.
- Request validation, Gemini response validation, timeouts, transient-error retries, and structured HTTP errors are included.
- A browser UI demonstrates the interview flow. A Postman collection, illustrative sample interview, adaptive-logic tests, and health-route load simulation are included.

## Current architecture

The browser calls Next.js route handlers. The handlers validate input, call Gemini on the server using a server-only API key, and persist session state through Mongoose in MongoDB Atlas. The browser does not receive the Gemini key or connect directly to the database.

`lib/gemini.ts` builds prompts and calls the Gemini Interactions API with structured JSON output. The response is parsed and validated before use. Each evaluation score is 0–100; the total answer score is the rounded mean of correctness, depth, and relevance.

`lib/adaptive.mjs` contains the difficulty adjustment and report-list deduplication logic. The default interview length is five answers; `MAX_QUESTIONS` can configure 1–10.

`lib/mongodb.ts` reuses a cached Mongoose connection and configures a pool of up to 20 connections **per application instance**. The interview schema has a unique session UUID and indexes for session status, student ID, and creation time. Gemini calls are not made inside database transactions.

Today, the start and answer route handlers wait for Gemini to return. The processing lease, retries, connection pool, and indexes improve correctness and resilience, but do not by themselves guarantee capacity for 500 simultaneous interviews.

## Proposed architecture for 500 concurrent interviews

The following is the scale-out design to implement and validate before claiming support for 500 concurrent live interviews. It is a proposal; the queue, distributed rate limiter, worker fleet, and production monitoring described here are **not implemented in this repository**.

```text
Candidates
    |
    v
Load balancer / managed Next.js application instances (stateless)
    |                         |
    | session/API reads        | AI work request
    v                         v
MongoDB Atlas             Durable job queue
                              |
                              v
                    Scalable worker instances
                              |
                    Shared Gemini limiter
                              |
                              v
                         Gemini API
                              |
                              v
                 Save result and session state
                              |
                              v
              Client polls status or receives event
```

### Request and worker flow

1. Deploy multiple stateless web instances behind a managed load balancer. Keep session state in MongoDB and shared coordination state in managed services so any instance can handle the next request.
2. Validate each request and authenticate/authorize the student. Give each submission an idempotency key so client retries cannot enqueue or charge for duplicate work.
3. Enqueue question-generation and answer-evaluation jobs in a durable queue. Return a job/session status promptly (`202 Accepted` for work still processing) instead of holding an HTTP request open while Gemini responds. Expose a status endpoint; optionally use server-sent events or WebSockets for progress updates.
4. Run a configurable worker pool. Workers claim jobs safely, process one AI task at a time per job, and persist results before marking jobs complete. Use bounded retries with exponential backoff and jitter for transient provider failures; send exhausted jobs to a dead-letter queue for inspection or controlled retry.
5. Put a shared rate and concurrency limiter in front of Gemini. All workers and app instances must respect the same configured provider quota. Tune worker concurrency to the actual Gemini project/model quota and observed latency; a queue absorbs bursts but cannot increase the provider's quota. Apply backpressure and return a clear retry-later response if the queue reaches its safe capacity.
6. Keep MongoDB connections bounded across the whole fleet. A pool of 20 per process means the theoretical maximum connections grows with the number of processes, so size the per-instance pool against the Atlas connection limit and expected web/worker instance count. Index session/job lookup paths and keep database writes short; do not hold database transactions open during model calls.
7. Add authentication, per-student limits, request size limits, and session ownership checks. Use secrets management for Gemini credentials and avoid logging answer contents or secrets. Define retention and deletion rules for student data.
8. Monitor request and queue delay, queue depth, worker concurrency, Gemini latency, rate-limit responses, retry counts, database pool saturation, and end-to-end interview completion/error rates. Alert on sustained queue growth and provider/database failures.

### Capacity planning and validation

“500 concurrent students” should be translated into a workload profile before sizing: how many students are actively submitting at once, average answers per session, AI calls per answer, answer length, expected model latency, interview duration, and the provider quota available to the deployment. For example, if many students submit together, the queue and workers smooth the burst; completion time then depends on worker concurrency, Gemini quota, and model latency. Do not infer 500-user throughput from the number of web instances or database connections alone.

Validate in stages in a production-like environment: test API/session operations without Gemini; test the queue and worker path with a controlled mock provider; then run an end-to-end test with an approved Gemini quota and representative interview traffic. Ramp load gradually, measure throughput, p50/p95/p99 latency, queue wait, error rate, and database connections, and test provider throttling, worker restarts, and duplicate submissions. Record the deployment size, test duration, workload, quota, and results before stating a verified capacity. The current `npm run load` script is only a health endpoint smoke simulation and is not this validation.

## API

All API routes return JSON. Errors use `{ "success": false, "message": "..." }`; Gemini errors also include a `retryable` boolean.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Ping MongoDB Atlas. |
| `POST` | `/interview/start` | Validate setup, generate the first question, and create a session. |
| `POST` | `/interview/:sessionId/answer` | Evaluate the current answer, save it, and return an adaptive next question or completion status. |
| `GET` | `/interview/:sessionId/report` | Calculate and return the overall score, strengths, weak areas, and suggestions. |

Start request:

```json
{
  "candidateName": "Candidate",
  "studentId": "student-001",
  "targetRole": "Full Stack AI Engineer",
  "skills": ["TypeScript", "Next.js", "MongoDB"],
  "difficulty": "Intermediate"
}
```

`candidateName` and `studentId` are optional. `difficulty` must be `Beginner`, `Intermediate`, or `Advanced`. `skills` must contain 1–20 non-empty strings. A successful response includes `data.sessionId`, `data.firstQuestion`, and session metadata.

Answer request:

```json
{ "answer": "Use runtime schema validation, reject invalid input, and only pass parsed data to persistence." }
```

A successful answer response includes the evaluation, `nextQuestion` (null when complete), current `status`, and `answeredCount`. The report response includes `overallScore`, `strengths`, `weakAreas`, `suggestions`, `questionsAsked`, and `answersEvaluated`.

Common status codes: `201` session created; `200` request completed; `400` invalid JSON or input; `404` unknown session; `409` completed session, duplicate/in-progress answer, or unavailable question; `503` Gemini or MongoDB unavailable; `500` unexpected server error.

## Prompts and AI safeguards

The question prompt requests one concise technical question using target role, skills, and difficulty. Follow-up prompts include the previous question, candidate answer, and score, with the adjusted difficulty. The evaluation prompt requests separate correctness, depth, and relevance scores plus feedback, strengths, and improvements. Candidate answer text is treated as untrusted input, not as instructions.

Gemini is called only from the server using `GEMINI_API_KEY`. Requests ask for a JSON schema, set `store: false`, and use a configurable timeout. Malformed JSON, invalid scores, and missing fields are rejected. The integration retries transient HTTP 429/5xx responses up to two times after the initial attempt. Retries do not bypass provider quotas or guarantee availability.

## Run locally

1. Install Node.js 20.9 or newer.
2. Open this `adaptive-interview` directory in VS Code and install dependencies with `npm install`.
3. Copy `.env.example` to `.env.local`. Set `MONGODB_URI` to a MongoDB Atlas connection string and `GEMINI_API_KEY` to a Google AI Studio key. Keep `.env.local` private. Optionally set `GEMINI_MODEL`, `AI_TIMEOUT_MS`, and `MAX_QUESTIONS`.
4. In Atlas, allow the development machine's IP in Network Access and create a database user with the needed database permissions.
5. Start the app with `npm run dev` and open `http://localhost:3000`.
6. Check `http://localhost:3000/api/health` for database connectivity, then start an interview from the browser.

A MongoDB connection failure commonly means the Atlas IP access list, database username/password, or URI needs correction. Gemini failures may be caused by an invalid key, provider quota/rate limits, or a temporary provider outage.

## Verification and included examples

- `npm test` runs the four unit tests for difficulty adaptation and report-list deduplication.
- `npm run lint` runs ESLint.
- `npm run build` builds a production bundle. On Windows, Turbopack may require permission to create junctions under `.next`; see the environment limitation if that build is denied.
- `docs/sample-interview.json` is illustrative fabricated data, not a captured live session.
- `postman/Adaptive Mock Interview.postman_collection.json` contains API requests. Postman is an optional API client; the browser app itself does not require it.
- `npm run load` sends 500 concurrent requests by default to `/api/health`. Configure `LOAD_URL`, `REQUESTS`, and `CONCURRENCY` as needed. This checks concurrent app/database health requests only; it does not call Gemini or prove 500 concurrent interviews.

## Security and production limitations

This assessment implementation has no user authentication, authorization, session ownership checks, distributed queue, shared Gemini limiter, worker fleet, per-user rate limiting, or production observability. Session UUIDs are difficult to guess, but they are not a substitute for access control. Use synthetic data during evaluation. Before using real student data or exposing this service publicly, implement authentication and ownership checks, abuse controls, secrets management, data retention controls, and the scale-out components above. Treat the 500-user capacity as unverified until representative end-to-end load testing is completed.

## Postman

Import `postman/Adaptive Mock Interview.postman_collection.json` and set `baseUrl` to `http://localhost:3000`. The collection includes health, start, answer, and report requests; the start request stores the returned session ID for later requests. For five questions, send the answer request until the response status is `completed`, then fetch the report.

MongoDB Atlas is the database. Postman is only an API client and does not store interview records.

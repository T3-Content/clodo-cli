import { Effect, Schema } from "effect"
import { AuthError, ClodoError, InvalidInput, StorageError, WebhookError } from "../shared/errors.js"
import {
  EnrichmentRequest,
  EnrollRequest,
  SearchRequest,
  type JobStatus
} from "../shared/schemas.js"
import { makeClodoClient, validateEnrichment, validateSearch } from "./clodo-client.js"
import { makeToken, secureEqual, sha256Hex } from "./crypto.js"
import type { Env } from "./env.js"
import { handleWebhook } from "./webhook.js"
import { makeRepository, type DeviceRow, type JobRow } from "./repository.js"

const json = (body: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", ...headers }
})

const errorResponse = (error: unknown) => {
  if (error instanceof AuthError) return json({ error: { type: "unauthorized", message: error.message, retryable: false } }, 401)
  if (error instanceof InvalidInput) return json({ error: { type: "invalid_request", message: error.message, retryable: false } }, 400)
  if (error instanceof ClodoError) {
    return json({
      error: {
        type: error.status === 402 ? "insufficient_credits" : "clodo_error",
        message: error.message,
        retryable: error.retryable,
        ...(error.requestId ? { requestId: error.requestId } : {})
      }
    }, error.status)
  }
  if (error instanceof WebhookError) return json({ error: { type: "invalid_webhook", message: error.message, retryable: false } }, 401)
  if (error instanceof StorageError) return json({ error: { type: "storage_error", message: error.message, retryable: true } }, 503)
  const message = error instanceof Error ? error.message : "Internal error."
  return json({ error: { type: "internal_error", message, retryable: false } }, 500)
}

const runResponse = <E>(program: Effect.Effect<Response, E>) => Effect.runPromise(
  program.pipe(Effect.match({ onFailure: errorResponse, onSuccess: (response) => response }))
)

const readJson = (request: Request) => Effect.tryPromise({
  try: () => request.json() as Promise<unknown>,
  catch: () => new InvalidInput({ message: "Request body must be valid JSON." })
})

const decodeBody = <S extends Schema.Constraint>(schema: S, request: Request) =>
  readJson(request).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError((error) => error instanceof InvalidInput
      ? error
      : new InvalidInput({ message: error.message }))
  )

const bearerToken = (request: Request) => {
  const authorization = request.headers.get("authorization") ?? ""
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : undefined
}

const authenticate = (env: Env, request: Request) => Effect.gen(function* () {
  const token = bearerToken(request)
  if (!token) return yield* new AuthError({ message: "Missing device token." })
  const tokenHash = yield* Effect.promise(() => sha256Hex(`${env.TOKEN_PEPPER}:${token}`))
  const repository = makeRepository(env.DB)
  const device = yield* repository.findDevice(tokenHash)
  if (!device) return yield* new AuthError({ message: "Device token is invalid or revoked." })
  yield* repository.touchDevice(device.id, new Date().toISOString())
  return device
})

const parseStoredJson = (value: string | null) => {
  if (value === null) return null
  try {
    return JSON.parse(value) as unknown
  } catch {
    return null
  }
}

const publicJob = (row: JobRow) => ({
  id: row.id,
  clodoJobId: row.clodo_job_id,
  kind: row.kind,
  status: row.status,
  creditsCap: row.credits_cap,
  requestId: row.clodo_request_id,
  result: parseStoredJson(row.result_json),
  error: parseStoredJson(row.error_json),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  expiresAt: row.expires_at
})

const createJobDates = () => {
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  return { now: now.toISOString(), expiresAt: expiresAt.toISOString() }
}

const makeJob = (kind: string, device: DeviceRow, creditsCap: number | null, request: unknown) => ({
  id: makeToken("job"),
  deviceId: device.id,
  kind,
  creditsCap,
  requestJson: JSON.stringify(request),
  ...createJobDates()
})

const clodoJobStatus = (body: unknown): JobStatus | undefined => {
  if (typeof body !== "object" || body === null || !("status" in body)) return undefined
  const status = Reflect.get(body, "status")
  if (typeof status !== "string") return undefined
  if (["pending", "queued"].includes(status)) return "pending"
  if (["running", "processing", "in_progress"].includes(status)) return "running"
  if (["completed", "succeeded", "success"].includes(status)) return "completed"
  if (["failed", "error"].includes(status)) return "failed"
  if (["cancelled", "canceled"].includes(status)) return "cancelled"
  return undefined
}

const errorFromClodoJob = (body: unknown) => {
  if (typeof body !== "object" || body === null || !("error" in body)) return null
  return Reflect.get(body, "error")
}

const resultFromClodoJob = (body: unknown) => {
  if (typeof body !== "object" || body === null || !("result" in body)) return null
  return Reflect.get(body, "result")
}

const route = (request: Request, env: Env) => {
  const url = new URL(request.url)
  const repository = makeRepository(env.DB)
  const webhookUrl = new URL("/webhooks/clodo", url.origin).toString()
  const clodo = makeClodoClient(env.CLODO_API_KEY, webhookUrl)
  const configuredCap = Number.parseInt(env.MAX_JOB_CREDITS ?? "500", 10)
  const serverCap = Number.isFinite(configuredCap) && configuredCap > 0 ? configuredCap : 500

  if (request.method === "GET" && url.pathname === "/health") {
    return Promise.resolve(json({ ok: true }))
  }

  if (request.method === "POST" && url.pathname === "/webhooks/clodo") {
    return runResponse(handleWebhook(repository, env.CLODO_WEBHOOK_SECRET, request).pipe(
      Effect.as(new Response(null, { status: 204 }))
    ))
  }

  if (request.method === "POST" && url.pathname === "/v1/devices") {
    return runResponse(Effect.gen(function* () {
      const enrollmentToken = request.headers.get("x-enrollment-token") ?? ""
      if (!secureEqual(enrollmentToken, env.ENROLLMENT_TOKEN)) {
        return yield* new AuthError({ message: "Enrollment token is invalid." })
      }
      const input = yield* decodeBody(EnrollRequest, request)
      if (input.label.trim().length < 1 || input.label.length > 80) {
        return yield* new InvalidInput({ message: "Device label must be between 1 and 80 characters." })
      }
      const deviceId = makeToken("dev")
      const deviceToken = makeToken("dt")
      const tokenHash = yield* Effect.promise(() => sha256Hex(`${env.TOKEN_PEPPER}:${deviceToken}`))
      yield* repository.createDevice({
        id: deviceId,
        label: input.label.trim(),
        tokenHash,
        now: new Date().toISOString()
      })
      return json({ deviceId, deviceToken }, 201)
    }))
  }

  if (request.method === "GET" && url.pathname === "/v1/me") {
    return runResponse(authenticate(env, request).pipe(
      Effect.map((device) => json({
        id: device.id,
        label: device.label,
        createdAt: device.created_at,
        lastSeenAt: device.last_seen_at
      }))
    ))
  }

  if (request.method === "DELETE" && url.pathname === "/v1/me") {
    return runResponse(Effect.gen(function* () {
      const device = yield* authenticate(env, request)
      yield* repository.revokeDevice(device.id, new Date().toISOString())
      return new Response(null, { status: 204 })
    }))
  }

  if (request.method === "GET" && url.pathname === "/v1/status") {
    return runResponse(Effect.gen(function* () {
      const device = yield* authenticate(env, request)
      const clodoStatus = yield* clodo.check
      return json({
        ok: clodoStatus === "reachable",
        relay: "reachable",
        device: {
          id: device.id,
          label: device.label,
          createdAt: device.created_at,
          lastSeenAt: device.last_seen_at
        },
        clodo: clodoStatus,
        maxJobCredits: serverCap
      })
    }))
  }

  if (request.method === "POST" && url.pathname === "/v1/searches") {
    return runResponse(Effect.gen(function* () {
      const device = yield* authenticate(env, request)
      const input = yield* decodeBody(SearchRequest, request)
      yield* validateSearch(input, serverCap)
      const continueFrom = input.continueFrom
      const resolvedInput = yield* (continueFrom
        ? Effect.gen(function* () {
            const previous = yield* repository.findJob(continueFrom)
            if (!previous || previous.kind !== "people" || previous.status !== "completed" || !previous.clodo_job_id) {
              return yield* new InvalidInput({ message: "continueFrom must identify a completed People Search job." })
            }
            return { ...input, continueFrom: previous.clodo_job_id }
          })
        : Effect.succeed(input))
      const job = makeJob(input.mode, device, input.maxCredits, input)
      yield* repository.createJob(job)
      const submitted = yield* clodo.submitSearch(job.id, resolvedInput).pipe(
        Effect.tapError((error) => repository.failJob(
          job.id,
          JSON.stringify({ message: error.message }),
          error.requestId ?? null,
          new Date().toISOString()
        ))
      )
      yield* repository.attachClodoJob(
        job.id,
        submitted.accepted.id,
        submitted.requestId,
        new Date().toISOString()
      )
      const stored = yield* repository.findJob(job.id)
      if (!stored) return yield* new StorageError({ operation: "createSearch", message: "Created job was not found." })
      return json(publicJob(stored), 202)
    }))
  }

  const enrichmentMatch = /^\/v1\/enrich\/(email|professional-url|professional-profile|phone)$/.exec(url.pathname)
  if (request.method === "POST" && enrichmentMatch) {
    return runResponse(Effect.gen(function* () {
      const device = yield* authenticate(env, request)
      const input = yield* decodeBody(EnrichmentRequest, request)
      if (input.kind !== enrichmentMatch[1]) {
        return yield* new InvalidInput({ message: "Enrichment kind does not match the request path." })
      }
      yield* validateEnrichment(input)
      if (input.kind === "phone" && input.maxCredits !== 50) {
        return yield* new InvalidInput({ message: "Phone enrichment requires maxCredits=50." })
      }
      if (input.kind !== "phone") {
        const enriched = yield* clodo.enrich(makeToken("sync"), input)
        return json(enriched.body, 200, enriched.requestId ? { "x-request-id": enriched.requestId } : undefined)
      }

      const job = makeJob("phone", device, 50, input)
      yield* repository.createJob(job)
      const submitted = yield* clodo.enrich(job.id, input).pipe(
        Effect.tapError((error) => repository.failJob(
          job.id,
          JSON.stringify({ message: error.message }),
          error.requestId ?? null,
          new Date().toISOString()
        ))
      )
      const accepted = yield* Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }))(submitted.body).pipe(
        Effect.mapError((error) => new ClodoError({
          status: 502,
          message: error.message,
          retryable: false,
          ...(submitted.requestId ? { requestId: submitted.requestId } : {})
        }))
      )
      yield* repository.attachClodoJob(job.id, accepted.id, submitted.requestId, new Date().toISOString())
      const stored = yield* repository.findJob(job.id)
      if (!stored) return yield* new StorageError({ operation: "createPhoneJob", message: "Created job was not found." })
      return json(publicJob(stored), 202)
    }))
  }

  const jobMatch = /^\/v1\/jobs\/([^/]+)$/.exec(url.pathname)
  if (request.method === "GET" && jobMatch) {
    return runResponse(Effect.gen(function* () {
      yield* authenticate(env, request)
      const found = yield* repository.findJob(decodeURIComponent(jobMatch[1]!))
      if (!found) return json({ error: { type: "not_found", message: "Job not found.", retryable: false } }, 404)
      let stored: JobRow = found
      if (["pending", "running"].includes(stored.status) && stored.clodo_job_id) {
        const polled = yield* clodo.pollJob(stored.kind, stored.clodo_job_id).pipe(
          Effect.orElseSucceed(() => null)
        )
        const polledStatus = polled ? clodoJobStatus(polled.body) : undefined
        if (polled && polledStatus) {
          yield* repository.completeJob({
            clodoJobId: stored.clodo_job_id,
            status: polledStatus,
            resultJson: polledStatus === "completed" ? JSON.stringify(resultFromClodoJob(polled.body)) : null,
            errorJson: polledStatus === "failed" ? JSON.stringify(errorFromClodoJob(polled.body)) : null,
            deliveryId: null,
            now: new Date().toISOString()
          })
          const refreshed = yield* repository.findJob(stored.id)
          if (refreshed) stored = refreshed
        }
      }
      return json(publicJob(stored))
    }))
  }

  const cancelMatch = /^\/v1\/jobs\/([^/]+)\/cancel$/.exec(url.pathname)
  if (request.method === "POST" && cancelMatch) {
    return runResponse(Effect.gen(function* () {
      yield* authenticate(env, request)
      const stored = yield* repository.findJob(decodeURIComponent(cancelMatch[1]!))
      if (!stored) return json({ error: { type: "not_found", message: "Job not found.", retryable: false } }, 404)
      if (stored.kind !== "agentic" || !stored.clodo_job_id) {
        return yield* new InvalidInput({ message: "Only submitted Agentic Search jobs can be cancelled." })
      }
      const cancelled = yield* clodo.cancelAgentic(stored.clodo_job_id)
      yield* repository.completeJob({
        clodoJobId: stored.clodo_job_id,
        status: "cancelled" satisfies JobStatus,
        resultJson: JSON.stringify(cancelled.body),
        errorJson: null,
        deliveryId: null,
        now: new Date().toISOString()
      })
      const updated = yield* repository.findJob(stored.id)
      return json(updated ? publicJob(updated) : publicJob(stored), 202)
    }))
  }

  return Promise.resolve(json({ error: { type: "not_found", message: "Route not found.", retryable: false } }, 404))
}

export default {
  fetch: (request: Request, env: Env) => route(request, env),
  scheduled: (_controller: ScheduledController, env: Env, context: ExecutionContext) => {
    context.waitUntil(Effect.runPromise(
      makeRepository(env.DB).deleteExpiredJobs(new Date().toISOString()).pipe(
        Effect.orElseSucceed(() => undefined)
      )
    ))
  }
} satisfies ExportedHandler<Env>

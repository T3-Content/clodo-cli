import { Effect, Schema } from "effect"
import { ClodoError, InvalidInput } from "../shared/errors.js"
import type { EnrichmentRequest, SearchRequest } from "../shared/schemas.js"

const baseUrl = "https://api-public.clodo.ai/api/public/v1"

const AcceptedJob = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  created_at: Schema.String
})

const toMessage = (value: unknown) => {
  if (typeof value === "object" && value !== null && "error" in value) {
    const error = Reflect.get(value, "error")
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = Reflect.get(error, "message")
      if (typeof message === "string") return message
    }
  }
  if (typeof value === "object" && value !== null && "message" in value) {
    const message = Reflect.get(value, "message")
    if (typeof message === "string") return message
  }
  return "Clodo request failed."
}

const requestJson = (
  apiKey: string,
  path: string,
  init: RequestInit,
  idempotencyKey?: string
) => Effect.gen(function* () {
  const response = yield* Effect.tryPromise({
    try: () => fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        ...init.headers
      }
    }),
    catch: (cause) => new ClodoError({
      status: 503,
      message: cause instanceof Error ? cause.message : String(cause),
      retryable: true
    })
  })
  const requestId = response.headers.get("x-request-id")
  const body = yield* Effect.tryPromise({
    try: async () => response.headers.get("content-type")?.includes("application/json")
      ? await response.json() as unknown
      : await response.text(),
    catch: (cause) => new ClodoError({
      status: response.status,
      message: cause instanceof Error ? cause.message : "Could not read the Clodo response.",
      retryable: response.status >= 500,
      ...(requestId ? { requestId } : {})
    })
  })
  if (!response.ok) {
    return yield* new ClodoError({
      status: response.status,
      message: toMessage(body),
      retryable: response.status === 429 || response.status >= 500,
      ...(requestId ? { requestId } : {})
    })
  }
  return { body, requestId }
})

const compact = (entries: ReadonlyArray<readonly [string, unknown]>) =>
  Object.fromEntries(entries.filter(([, value]) => value !== undefined))

export const makeClodoClient = (apiKey: string, webhookUrl: string) => ({
  submitSearch: (jobId: string, request: SearchRequest) => Effect.gen(function* () {
    const path = request.mode === "people"
      ? "/search/"
      : request.mode === "deep"
        ? "/deep-search/"
        : "/agentic-search/"

    const body = request.mode === "people"
      ? compact([
          ["query", request.query],
          ["search_id", request.continueFrom],
          ["max_results", request.limit],
          ["webhook_url", webhookUrl]
        ])
      : request.mode === "deep"
        ? compact([
            ["query", request.query],
            ["mode", request.depth ?? "standard"],
            ["webhook_url", webhookUrl]
          ])
        : compact([
            ["query", request.query],
            ["target_results", request.targetResults],
            ["max_credits", request.maxCredits],
            ["webhook_url", webhookUrl]
          ])

    const response = yield* requestJson(apiKey, path, {
      method: "POST",
      body: JSON.stringify(body)
    }, jobId)
    const accepted = yield* Schema.decodeUnknownEffect(AcceptedJob)(response.body).pipe(
      Effect.mapError((error) => new ClodoError({
        status: 502,
        message: error.message,
        retryable: false,
        ...(response.requestId ? { requestId: response.requestId } : {})
      }))
    )
    return { accepted, requestId: response.requestId }
  }),

  enrich: (jobId: string, request: EnrichmentRequest) => Effect.gen(function* () {
    const path = request.kind === "email"
      ? "/enrich/email/"
      : request.kind === "professional-url"
        ? "/enrich/professional-url/"
        : request.kind === "professional-profile"
          ? "/enrich/professional-profile/"
          : "/enrich/phone/"
    const body = compact([
      ["professional_url", request.professionalUrl],
      ["email", request.email],
      ["first_name", request.firstName],
      ["last_name", request.lastName],
      ["company_name", request.companyName],
      ["domain", request.domain],
      ...(request.kind === "phone" ? [["webhook_url", webhookUrl] as const] : [])
    ])
    return yield* requestJson(apiKey, path, {
      method: "POST",
      body: JSON.stringify(body)
    }, request.kind === "phone" ? jobId : undefined)
  }),

  cancelAgentic: (clodoJobId: string) =>
    requestJson(apiKey, `/agentic-search/${encodeURIComponent(clodoJobId)}/cancel/`, {
      method: "POST",
      body: "{}"
    }),

  pollJob: (kind: string, clodoJobId: string) => Effect.gen(function* () {
    const resource = kind === "people"
      ? "search"
      : kind === "deep"
        ? "deep-search"
        : kind === "agentic"
          ? "agentic-search"
          : kind === "phone"
            ? "enrich/phone"
            : undefined
    if (!resource) {
      return yield* new InvalidInput({ message: `Jobs of kind ${kind} cannot be polled.` })
    }
    return yield* requestJson(apiKey, `/${resource}/${encodeURIComponent(clodoJobId)}/`, { method: "GET" })
  }),

  check: requestJson(apiKey, "/email/accounts/", { method: "GET" }).pipe(
    Effect.as("reachable" as const),
    Effect.orElseSucceed(() => "unreachable" as const)
  )
})

export const validateSearch = (request: SearchRequest, serverCap: number) => Effect.gen(function* () {
  if (request.maxCredits < 1 || request.maxCredits > serverCap) {
    return yield* new InvalidInput({ message: `maxCredits must be between 1 and ${serverCap}.` })
  }
  if (request.mode === "people") {
    if ((!request.query && !request.continueFrom) || (request.query && request.continueFrom)) {
      return yield* new InvalidInput({ message: "People Search requires exactly one of query or continueFrom." })
    }
    const limit = request.limit ?? 25
    if (limit < 25 || limit > 100) {
      return yield* new InvalidInput({ message: "People Search limit must be between 25 and 100." })
    }
    if (request.maxCredits < limit) {
      return yield* new InvalidInput({ message: "maxCredits must cover the People Search result limit." })
    }
  }
  if (request.mode === "deep") {
    if (!request.query) return yield* new InvalidInput({ message: "Deep Search requires a query." })
    const cost = (request.depth ?? "standard") === "extended" ? 400 : 200
    if (request.maxCredits !== cost) {
      return yield* new InvalidInput({ message: `Deep Search ${request.depth ?? "standard"} requires maxCredits=${cost}.` })
    }
  }
  if (request.mode === "agentic") {
    if (!request.query) return yield* new InvalidInput({ message: "Agentic Search requires a query." })
    if (request.maxCredits < 300 || request.maxCredits > 2000) {
      return yield* new InvalidInput({ message: "Agentic Search maxCredits must be between 300 and 2000." })
    }
    const target = request.targetResults ?? 50
    if (target < 1 || target > 50 || target > Math.floor((request.maxCredits - 100) / 4)) {
      return yield* new InvalidInput({ message: "Agentic targetResults is invalid for the requested credit cap." })
    }
  }
})

export const validateEnrichment = (request: EnrichmentRequest) => Effect.gen(function* () {
  const present = (value: string | undefined) => value !== undefined && value.trim().length > 0
  const byUrl = present(request.professionalUrl)
  const byEmail = present(request.email)
  const company = present(request.companyName)
  const domain = present(request.domain)
  const byName = present(request.firstName) && present(request.lastName) && company !== domain
  const shapeCount = Number(byUrl) + Number(byEmail) + Number(byName)

  if (domain && !request.domain!.includes(".")) {
    return yield* new InvalidInput({ message: "domain must contain a dot." })
  }
  if (request.kind === "email" && (shapeCount !== 1 || byEmail)) {
    return yield* new InvalidInput({ message: "Email enrichment requires a professional URL or name plus exactly one of company or domain." })
  }
  if (request.kind === "professional-url" && (shapeCount !== 1 || byUrl)) {
    return yield* new InvalidInput({ message: "Professional URL enrichment requires an email or name plus exactly one of company or domain." })
  }
  if (request.kind === "professional-profile" && (shapeCount !== 1 || !byUrl)) {
    return yield* new InvalidInput({ message: "Professional profile enrichment requires only a professional URL." })
  }
  if (request.kind === "phone" && shapeCount !== 1) {
    return yield* new InvalidInput({ message: "Phone enrichment requires exactly one supported lookup shape." })
  }
})

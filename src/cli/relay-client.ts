import { Context, Effect, Layer, Schema } from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse
} from "effect/unstable/http"
import { RelayError } from "../shared/errors.js"
import {
  DeviceInfo,
  EnrollResponse,
  Job,
  ServiceStatus,
  type EnrichmentRequest,
  type Job as JobValue,
  type LocalConfig,
  type SearchRequest
} from "../shared/schemas.js"

const normalizeRelayUrl = (url: string) => url.replace(/\/+$/, "")

const messageFromBody = (body: unknown) => {
  if (typeof body === "object" && body !== null && "error" in body) {
    const error = Reflect.get(body, "error")
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = Reflect.get(error, "message")
      if (typeof message === "string") return message
    }
  }
  return "Relay request failed."
}

const mapHttpError = (cause: unknown) => new RelayError({
  status: 503,
  message: cause instanceof Error ? cause.message : String(cause),
  retryable: true
})

export class RelayClient extends Context.Service<RelayClient, {
  readonly enroll: (relayUrl: string, enrollmentToken: string, label: string) => Effect.Effect<{
    deviceId: string
    deviceToken: string
  }, RelayError>
  readonly me: (config: LocalConfig) => Effect.Effect<typeof DeviceInfo.Type, RelayError>
  readonly status: (config: LocalConfig) => Effect.Effect<typeof ServiceStatus.Type, RelayError>
  readonly logout: (config: LocalConfig) => Effect.Effect<void, RelayError>
  readonly search: (config: LocalConfig, request: SearchRequest) => Effect.Effect<JobValue, RelayError>
  readonly enrich: (config: LocalConfig, request: EnrichmentRequest) => Effect.Effect<unknown, RelayError>
  readonly getJob: (config: LocalConfig, jobId: string) => Effect.Effect<JobValue, RelayError>
  readonly cancelJob: (config: LocalConfig, jobId: string) => Effect.Effect<JobValue, RelayError>
  readonly waitForJob: (config: LocalConfig, job: JobValue) => Effect.Effect<JobValue, RelayError>
}>()("clodo/RelayClient") {}

export const RelayClientLive = Layer.effect(RelayClient, Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient

  const execute = (
    config: Pick<LocalConfig, "relayUrl">,
    path: string,
    method: "GET" | "POST" | "DELETE",
    options?: { token?: string; enrollmentToken?: string; body?: unknown }
  ) => Effect.gen(function* () {
    const request = HttpClientRequest.make(method)(`${normalizeRelayUrl(config.relayUrl)}${path}`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({
        ...(options?.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options?.enrollmentToken ? { "x-enrollment-token": options.enrollmentToken } : {})
      })
    )
    const withBody = options && "body" in options
      ? yield* HttpClientRequest.bodyJson(request, options.body).pipe(Effect.mapError(mapHttpError))
      : request
    const response = yield* http.execute(withBody).pipe(
      Effect.timeout("30 seconds"),
      Effect.mapError(mapHttpError)
    )
    if (response.status === 204) return { response, body: null }
    const body = yield* response.json.pipe(Effect.mapError(mapHttpError))
    if (response.status < 200 || response.status >= 300) {
      return yield* new RelayError({
        status: response.status,
        message: messageFromBody(body),
        retryable: response.status === 429 || response.status >= 500
      })
    }
    return { response, body }
  })

  const decode = <S extends Schema.Constraint>(schema: S, input: unknown) =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError((error) => new RelayError({ status: 502, message: error.message, retryable: false }))
    )

  const authenticated = (config: LocalConfig, path: string, method: "GET" | "POST" | "DELETE", body?: unknown) =>
    execute(config, path, method, { token: config.deviceToken, ...(body === undefined ? {} : { body }) })

  const getJob = (config: LocalConfig, jobId: string) => Effect.gen(function* () {
    const result = yield* authenticated(config, `/v1/jobs/${encodeURIComponent(jobId)}`, "GET")
    return yield* decode(Job, result.body)
  })

  const waitForJob = (config: LocalConfig, initial: JobValue) => Effect.gen(function* () {
    let current = initial
    const interval = current.kind === "deep"
      ? "30 seconds"
      : current.kind === "phone"
        ? "10 seconds"
        : current.kind === "agentic"
          ? "15 seconds"
          : "5 seconds"
    const deadline = Date.now() + 30 * 60 * 1000
    while (Date.now() < deadline) {
      if (["completed", "failed", "cancelled"].includes(current.status)) return current
      yield* Effect.sleep(interval)
      current = yield* getJob(config, current.id)
    }
    return yield* new RelayError({ status: 408, message: "Timed out waiting for the Clodo job.", retryable: true })
  })

  return RelayClient.of({
    enroll: (relayUrl, enrollmentToken, label) => Effect.gen(function* () {
      const result = yield* execute({ relayUrl }, "/v1/devices", "POST", {
        enrollmentToken,
        body: { label }
      })
      return yield* decode(EnrollResponse, result.body)
    }),
    me: (config) => Effect.gen(function* () {
      const result = yield* authenticated(config, "/v1/me", "GET")
      return yield* decode(DeviceInfo, result.body)
    }),
    status: (config) => Effect.gen(function* () {
      const result = yield* authenticated(config, "/v1/status", "GET")
      return yield* decode(ServiceStatus, result.body)
    }),
    logout: (config) => authenticated(config, "/v1/me", "DELETE").pipe(Effect.asVoid),
    search: (config, request) => Effect.gen(function* () {
      const result = yield* authenticated(config, "/v1/searches", "POST", request)
      return yield* decode(Job, result.body)
    }),
    enrich: (config, request) => Effect.gen(function* () {
      const result = yield* authenticated(config, `/v1/enrich/${request.kind}`, "POST", request)
      if (request.kind === "phone") return yield* decode(Job, result.body)
      return result.body
    }),
    getJob,
    cancelJob: (config, jobId) => Effect.gen(function* () {
      const result = yield* authenticated(config, `/v1/jobs/${encodeURIComponent(jobId)}/cancel`, "POST", {})
      return yield* decode(Job, result.body)
    }),
    waitForJob
  })
})).pipe(Layer.provide(FetchHttpClient.layer))

import { Schema } from "effect"

export const SearchMode = Schema.Literals(["people", "deep", "agentic"])
export type SearchMode = typeof SearchMode.Type

export const JobStatus = Schema.Literals(["pending", "running", "completed", "failed", "cancelled"])
export type JobStatus = typeof JobStatus.Type

export const DeviceSession = Schema.Struct({
  deviceId: Schema.String,
  deviceToken: Schema.String,
  relayUrl: Schema.String
})
export type DeviceSession = typeof DeviceSession.Type

export const LocalConfig = Schema.Struct({
  relayUrl: Schema.String,
  deviceId: Schema.String,
  deviceToken: Schema.String
})
export type LocalConfig = typeof LocalConfig.Type

export const DeviceInfo = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  createdAt: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.String)
})

export const ServiceStatus = Schema.Struct({
  ok: Schema.Boolean,
  relay: Schema.Literal("reachable"),
  device: DeviceInfo,
  clodo: Schema.Literals(["configured", "reachable", "unreachable"]),
  maxJobCredits: Schema.Number
})

export const SearchRequest = Schema.Struct({
  mode: SearchMode,
  query: Schema.optionalKey(Schema.String),
  continueFrom: Schema.optionalKey(Schema.String),
  limit: Schema.optionalKey(Schema.Number),
  depth: Schema.optionalKey(Schema.Literals(["standard", "extended"])),
  targetResults: Schema.optionalKey(Schema.Number),
  maxCredits: Schema.Number
})
export type SearchRequest = typeof SearchRequest.Type

export const Job = Schema.Struct({
  id: Schema.String,
  clodoJobId: Schema.NullOr(Schema.String),
  kind: Schema.String,
  status: JobStatus,
  creditsCap: Schema.NullOr(Schema.Number),
  requestId: Schema.NullOr(Schema.String),
  result: Schema.Unknown,
  error: Schema.Unknown,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  expiresAt: Schema.String
})
export type Job = typeof Job.Type

export const EnrichmentKind = Schema.Literals(["email", "professional-url", "professional-profile", "phone"])
export type EnrichmentKind = typeof EnrichmentKind.Type

export const EnrichmentRequest = Schema.Struct({
  kind: EnrichmentKind,
  professionalUrl: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  firstName: Schema.optionalKey(Schema.String),
  lastName: Schema.optionalKey(Schema.String),
  companyName: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  maxCredits: Schema.optionalKey(Schema.Number)
})
export type EnrichmentRequest = typeof EnrichmentRequest.Type

export const ErrorResponse = Schema.Struct({
  error: Schema.Struct({
    type: Schema.String,
    message: Schema.String,
    retryable: Schema.Boolean,
    requestId: Schema.optionalKey(Schema.String)
  })
})
export type ErrorResponse = typeof ErrorResponse.Type

export const EnrollRequest = Schema.Struct({
  label: Schema.String
})

export const EnrollResponse = Schema.Struct({
  deviceId: Schema.String,
  deviceToken: Schema.String
})

export const WebhookPayload = Schema.Struct({
  id: Schema.String,
  event_type: Schema.String
})

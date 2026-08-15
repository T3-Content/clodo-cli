import { hostname } from "node:os"
import { Console, Effect, Redacted, Schema } from "effect"
import { Argument, Command, Flag, Prompt } from "effect/unstable/cli"
import type { EnrichmentRequest, SearchRequest } from "../shared/schemas.js"
import { Job } from "../shared/schemas.js"
import { RelayError } from "../shared/errors.js"
import { ConfigStore } from "./config-store.js"
import { printLoggedIn, printLoggedOut, printValue } from "./output.js"
import { RelayClient } from "./relay-client.js"

const jsonFlag = Flag.boolean("json").pipe(Flag.withDescription("Emit compact JSON."))
const noWaitFlag = Flag.boolean("no-wait").pipe(Flag.withDescription("Return after the job is submitted."))

const nonEmpty = (value: string) => value.trim() === "" ? undefined : value.trim()

const enrichmentRequest = (
  kind: EnrichmentRequest["kind"],
  input: {
    url: string
    email: string
    first: string
    last: string
    company: string
    domain: string
    maxCredits?: number
  }
) => {
  const professionalUrl = nonEmpty(input.url)
  const email = nonEmpty(input.email)
  const firstName = nonEmpty(input.first)
  const lastName = nonEmpty(input.last)
  const companyName = nonEmpty(input.company)
  const domain = nonEmpty(input.domain)

  return {
    kind,
    ...(professionalUrl ? { professionalUrl } : {}),
    ...(email ? { email } : {}),
    ...(firstName ? { firstName } : {}),
    ...(lastName ? { lastName } : {}),
    ...(companyName ? { companyName } : {}),
    ...(domain ? { domain } : {}),
    ...(input.maxCredits === undefined ? {} : { maxCredits: input.maxCredits })
  }
}

const commonEnrichmentFlags = {
  url: Flag.string("url").pipe(Flag.withDefault(""), Flag.withDescription("LinkedIn profile URL.")),
  email: Flag.string("email").pipe(Flag.withDefault(""), Flag.withDescription("Professional email.")),
  first: Flag.string("first").pipe(Flag.withDefault(""), Flag.withDescription("First name.")),
  last: Flag.string("last").pipe(Flag.withDefault(""), Flag.withDescription("Last name.")),
  company: Flag.string("company").pipe(Flag.withDefault(""), Flag.withDescription("Company name.")),
  domain: Flag.string("domain").pipe(Flag.withDefault(""), Flag.withDescription("Company domain.")),
  json: jsonFlag
}

const login = Command.make("login", {
  relay: Flag.string("relay").pipe(
    Flag.withDefault(process.env.CLODO_RELAY_URL ?? "http://127.0.0.1:8787"),
    Flag.withDescription("Relay base URL.")
  ),
  device: Flag.string("device").pipe(Flag.withDefault(hostname()), Flag.withDescription("Device label.")),
  json: jsonFlag
}, ({ relay: relayUrl, device, json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const secret = process.env.CLODO_ENROLLMENT_TOKEN
    ? Redacted.make(process.env.CLODO_ENROLLMENT_TOKEN)
    : yield* Prompt.run(Prompt.password({ message: "Enrollment token" }))
  const session = yield* relay.enroll(relayUrl, Redacted.value(secret), device)
  const normalizedRelayUrl = relayUrl.replace(/\/+$/, "")
  yield* store.save({
    relayUrl: normalizedRelayUrl,
    deviceId: session.deviceId,
    deviceToken: session.deviceToken
  })
  yield* printLoggedIn(normalizedRelayUrl, session.deviceId, json)
})).pipe(Command.withDescription("Enroll this machine with the Clodo relay."))

const logout = Command.make("logout", { json: jsonFlag }, ({ json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  yield* relay.logout(config)
  yield* store.remove
  yield* printLoggedOut(json)
})).pipe(Command.withDescription("Revoke this device and remove its local session."))

const status = Command.make("status", { json: jsonFlag }, ({ json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const result = yield* relay.status(config)
  yield* printValue({ ...result, config: { relayUrl: config.relayUrl, deviceId: config.deviceId } }, json)
})).pipe(Command.withDescription("Check local login, relay access, and Clodo connectivity."))

const search = Command.make("search", {
  query: Argument.string("query"),
  mode: Flag.choice("mode", ["people", "deep", "agentic"]).pipe(Flag.withDefault("people")),
  limit: Flag.integer("limit").pipe(Flag.withDefault(25)),
  depth: Flag.choice("depth", ["standard", "extended"]).pipe(Flag.withDefault("standard")),
  target: Flag.integer("target").pipe(Flag.withDefault(25)),
  maxCredits: Flag.integer("max-credits").pipe(Flag.withDefault(25)),
  noWait: noWaitFlag,
  json: jsonFlag
}, ({ query, mode, limit, depth, target, maxCredits, noWait, json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const request: SearchRequest = {
    mode,
    query,
    maxCredits,
    ...(mode === "people" ? { limit } : {}),
    ...(mode === "deep" ? { depth } : {}),
    ...(mode === "agentic" ? { targetResults: target } : {})
  }
  const submitted = yield* relay.search(config, request)
  const result = noWait ? submitted : yield* relay.waitForJob(config, submitted)
  yield* printValue(result, json)
})).pipe(Command.withDescription("Find people with People, Deep, or Agentic Search."))

const continueSearch = Command.make("continue", {
  jobId: Argument.string("job-id"),
  limit: Flag.integer("limit").pipe(Flag.withDefault(25)),
  maxCredits: Flag.integer("max-credits").pipe(Flag.withDefault(25)),
  noWait: noWaitFlag,
  json: jsonFlag
}, ({ jobId, limit, maxCredits, noWait, json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const submitted = yield* relay.search(config, {
    mode: "people",
    continueFrom: jobId,
    limit,
    maxCredits
  })
  const result = noWait ? submitted : yield* relay.waitForJob(config, submitted)
  yield* printValue(result, json)
})).pipe(Command.withDescription("Fetch the next non-overlapping People Search page."))

const makeEnrichCommand = (
  name: "email" | "url" | "profile" | "phone",
  kind: EnrichmentRequest["kind"]
) => Command.make(name, {
  ...commonEnrichmentFlags,
  maxCredits: Flag.integer("max-credits").pipe(Flag.withDefault(0)),
  noWait: noWaitFlag
}, (input) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const request = enrichmentRequest(kind, {
    ...input,
    ...(kind === "phone" ? { maxCredits: input.maxCredits } : {})
  })
  const enriched = yield* relay.enrich(config, request)
  if (kind === "phone") {
    const job = yield* Schema.decodeUnknownEffect(Job)(enriched).pipe(
      Effect.mapError((error) => new RelayError({ status: 502, message: error.message, retryable: false }))
    )
    const result = input.noWait ? job : yield* relay.waitForJob(config, job)
    return yield* printValue(result, input.json)
  }
  return yield* printValue(enriched, input.json)
})).pipe(Command.withDescription(`Run ${kind} enrichment.`))

const enrich = Command.make("enrich").pipe(Command.withSubcommands([
  makeEnrichCommand("email", "email"),
  makeEnrichCommand("url", "professional-url"),
  makeEnrichCommand("profile", "professional-profile"),
  makeEnrichCommand("phone", "phone")
]))

const getJob = Command.make("get", {
  jobId: Argument.string("job-id"),
  wait: Flag.boolean("wait"),
  json: jsonFlag
}, ({ jobId, wait, json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const job = yield* relay.getJob(config, jobId)
  const result = wait ? yield* relay.waitForJob(config, job) : job
  yield* printValue(result, json)
}))

const cancelJob = Command.make("cancel", {
  jobId: Argument.string("job-id"),
  json: jsonFlag
}, ({ jobId, json }) => Effect.gen(function* () {
  const relay = yield* RelayClient
  const store = yield* ConfigStore
  const config = yield* store.load
  const result = yield* relay.cancelJob(config, jobId)
  yield* printValue(result, json)
}))

const jobs = Command.make("jobs").pipe(Command.withSubcommands([getJob, cancelJob]))

export const clodoCommand = Command.make("clodo").pipe(
  Command.withDescription("Search and enrich people through a private Clodo relay."),
  Command.withSubcommands([login, logout, status, search, continueSearch, enrich, jobs])
)

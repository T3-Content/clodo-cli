import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { InvalidInput } from "../src/shared/errors.js"
import { validateEnrichment, validateSearch } from "../src/worker/clodo-client.js"

it.effect("accepts the minimum People Search budget", () => Effect.gen(function* () {
  yield* validateSearch({
    mode: "people",
    query: "developer relations leaders at Acme",
    limit: 25,
    maxCredits: 25
  }, 500)
}))

it.effect("rejects a Deep Search cap that does not match its fixed price", () => Effect.gen(function* () {
  const error = yield* validateSearch({
    mode: "deep",
    query: "developer relations leaders at Acme",
    depth: "standard",
    maxCredits: 25
  }, 500).pipe(Effect.flip)

  expect(error).toBeInstanceOf(InvalidInput)
  expect(error.message).toContain("maxCredits=200")
}))

it.effect("rejects mixed professional URL lookup shapes", () => Effect.gen(function* () {
  const error = yield* validateEnrichment({
    kind: "professional-url",
    email: "ada@example.com",
    firstName: "Ada",
    lastName: "Lovelace",
    domain: "example.com"
  }).pipe(Effect.flip)

  expect(error).toBeInstanceOf(InvalidInput)
}))

it.effect("accepts profile enrichment by professional URL", () =>
  validateEnrichment({
    kind: "professional-profile",
    professionalUrl: "https://www.linkedin.com/in/example"
  }))

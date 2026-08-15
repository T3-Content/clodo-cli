import { Effect, Schema } from "effect"
import { WebhookError } from "../shared/errors.js"
import { WebhookPayload } from "../shared/schemas.js"
import { verifyWebhookSignature } from "./crypto.js"
import type { Repository } from "./repository.js"

const parseJson = (body: Uint8Array) => Effect.try({
  try: () => JSON.parse(new TextDecoder().decode(body)) as unknown,
  catch: () => new WebhookError({ message: "Webhook body is not valid JSON." })
})

const webhookResult = (record: object) => Object.fromEntries(
  Object.entries(record).filter(([key]) => key !== "id" && key !== "event_type")
)

export const handleWebhook = (
  repository: Repository,
  secret: string,
  request: Request
) => Effect.gen(function* () {
  const body = new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))
  const signature = request.headers.get("clodo-signature") ?? ""
  const verified = yield* Effect.promise(() => verifyWebhookSignature(secret, body, signature))
  if (!verified) return yield* new WebhookError({ message: "Invalid webhook signature." })

  const input = yield* parseJson(body)
  const payload = yield* Schema.decodeUnknownEffect(WebhookPayload)(input).pipe(
    Effect.mapError((error) => new WebhookError({ message: error.message }))
  )
  const eventType = payload.event_type
  const status = eventType.endsWith(".completed") ? "completed" : eventType.endsWith(".failed") ? "failed" : undefined
  if (!status) return yield* new WebhookError({ message: `Unsupported webhook event: ${eventType}` })

  const record = typeof input === "object" && input !== null ? input : {}
  const error = "error" in record ? Reflect.get(record, "error") : null
  yield* repository.completeJob({
    clodoJobId: payload.id,
    status,
    resultJson: status === "completed" ? JSON.stringify(webhookResult(record)) : null,
    errorJson: status === "failed" ? JSON.stringify(error) : null,
    deliveryId: request.headers.get("clodo-webhook-id"),
    now: new Date().toISOString()
  })
})

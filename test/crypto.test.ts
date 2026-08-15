import { expect, it } from "@effect/vitest"
import { verifyWebhookSignature } from "../src/worker/crypto.js"

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

const sign = async (secret: string, timestamp: number, body: Uint8Array) => {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const prefix = encoder.encode(`${timestamp}.`)
  const signed = new Uint8Array(prefix.length + body.length)
  signed.set(prefix)
  signed.set(body, prefix.length)
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, signed)))
}

it("verifies the signed raw webhook body", async () => {
  const timestamp = 1_800_000_000
  const body = new TextEncoder().encode('{"event_type":"search.completed","id":"dj_123"}')
  const signature = await sign("whsec_test", timestamp, body)

  await expect(verifyWebhookSignature(
    "whsec_test",
    body,
    `t=${timestamp},v1=${signature}`,
    timestamp
  )).resolves.toBe(true)
})

it("rejects stale webhook signatures", async () => {
  const timestamp = 1_800_000_000
  const body = new TextEncoder().encode("{}")
  const signature = await sign("whsec_test", timestamp, body)

  await expect(verifyWebhookSignature(
    "whsec_test",
    body,
    `t=${timestamp},v1=${signature}`,
    timestamp + 301
  )).resolves.toBe(false)
})

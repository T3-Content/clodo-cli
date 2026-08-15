const encoder = new TextEncoder()

const bytesToHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

const hexToBytes = (hex: string) => {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return undefined
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    const value = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    if (!Number.isFinite(value)) return undefined
    bytes[index] = value
  }
  return bytes
}

const constantTimeEqual = (left: Uint8Array, right: Uint8Array) => {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index]! ^ right[index]!
  }
  return difference === 0
}

export const secureEqual = (left: string, right: string) =>
  constantTimeEqual(encoder.encode(left), encoder.encode(right))

export const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value))
  return bytesToHex(new Uint8Array(digest))
}

export const makeToken = (prefix: string) => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const base64 = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
  return `${prefix}_${base64}`
}

export const verifyWebhookSignature = async (
  secret: string,
  body: Uint8Array,
  signatureHeader: string,
  nowSeconds = Math.floor(Date.now() / 1000)
) => {
  const parts = new Map(
    signatureHeader.split(",").flatMap((part) => {
      const separator = part.indexOf("=")
      return separator === -1 ? [] : [[part.slice(0, separator), part.slice(separator + 1)] as const]
    })
  )
  const timestampText = parts.get("t")
  const signatureHex = parts.get("v1")
  if (!timestampText || !signatureHex) return false

  const timestamp = Number.parseInt(timestampText, 10)
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > 300) return false

  const supplied = hexToBytes(signatureHex)
  if (!supplied) return false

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
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, signed))
  return constantTimeEqual(expected, supplied)
}

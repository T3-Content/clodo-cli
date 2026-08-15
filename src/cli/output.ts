import { Console, Effect } from "effect"

export const printValue = (value: unknown, json: boolean) =>
  Console.log(JSON.stringify(value, null, json ? undefined : 2))

export const printLoggedOut = (json: boolean) =>
  json ? printValue({ ok: true, loggedIn: false }, true) : Console.log("Logged out.")

export const printLoggedIn = (relayUrl: string, deviceId: string, json: boolean) =>
  json
    ? printValue({ ok: true, loggedIn: true, relayUrl, deviceId }, true)
    : Effect.all([
        Console.log("Logged in."),
        Console.log(`Relay: ${relayUrl}`),
        Console.log(`Device: ${deviceId}`)
      ], { discard: true })

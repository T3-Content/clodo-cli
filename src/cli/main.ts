#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Cause, Console, Effect, Layer, Result } from "effect"
import { Command } from "effect/unstable/cli"
import { clodoCommand } from "./commands.js"
import { ConfigStoreLive } from "./config-store.js"
import { RelayClientLive } from "./relay-client.js"

const ConfigAndNode = Layer.provideMerge(ConfigStoreLive, NodeServices.layer)
const AppLayer = Layer.mergeAll(ConfigAndNode, RelayClientLive)

const failureDetails = (cause: Cause.Cause<unknown>) => {
  const found = Cause.findError(cause)
  if (Result.isFailure(found)) return { type: "defect", message: Cause.pretty(cause) }
  const error = found.success
  const type = typeof error === "object" && error !== null && "_tag" in error
    ? String(Reflect.get(error, "_tag"))
    : "error"
  const message = typeof error === "object" && error !== null && "message" in error
    ? String(Reflect.get(error, "message"))
    : String(error)
  return { type, message }
}

const reportFailure = (cause: Cause.Cause<unknown>) => {
  const error = failureDetails(cause)
  return process.argv.includes("--json")
    ? Console.error(JSON.stringify({ ok: false, error }))
    : Console.error(`${error.type}: ${error.message}`)
}

Command.run(clodoCommand, { version: "0.1.0" }).pipe(
  Effect.provide(AppLayer),
  Effect.tapCause(reportFailure),
  NodeRuntime.runMain({ disableErrorReporting: true })
)

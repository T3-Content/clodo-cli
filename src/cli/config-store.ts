import { homedir } from "node:os"
import { join } from "node:path"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import { ConfigError } from "../shared/errors.js"
import { LocalConfig, type LocalConfig as LocalConfigValue } from "../shared/schemas.js"

const configDirectory = join(homedir(), ".config", "clodo")
export const configPath = join(configDirectory, "config.json")

const wrapPlatformError = (message: string) =>
  Effect.mapError((cause: unknown) => new ConfigError({
    message: `${message}: ${cause instanceof Error ? cause.message : String(cause)}`
  }))

export class ConfigStore extends Context.Service<ConfigStore, {
  readonly load: Effect.Effect<LocalConfigValue, ConfigError>
  readonly save: (config: LocalConfigValue) => Effect.Effect<void, ConfigError>
  readonly remove: Effect.Effect<void, ConfigError>
  readonly exists: Effect.Effect<boolean, ConfigError>
}>()("clodo/ConfigStore") {}

export const ConfigStoreLive = Layer.effect(ConfigStore, Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem

  const loadFromFile = fs.readFileString(configPath).pipe(
    wrapPlatformError("Could not read the Clodo configuration"),
    Effect.flatMap((text) => Effect.try({
      try: () => JSON.parse(text) as unknown,
      catch: () => new ConfigError({ message: "The Clodo configuration is not valid JSON." })
    })),
    Effect.flatMap(Schema.decodeUnknownEffect(LocalConfig)),
    Effect.mapError((error) => error instanceof ConfigError
      ? error
      : new ConfigError({ message: error.message }))
  )

  const load = Effect.gen(function* () {
    const relayUrl = process.env.CLODO_RELAY_URL
    const deviceToken = process.env.CLODO_DEVICE_TOKEN
    const deviceId = process.env.CLODO_DEVICE_ID
    if (relayUrl && deviceToken && deviceId) return { relayUrl, deviceToken, deviceId }
    const fileExists = yield* fs.exists(configPath).pipe(wrapPlatformError("Could not inspect the Clodo configuration"))
    if (!fileExists) {
      return yield* new ConfigError({ message: "Not logged in. Run `clodo login`." })
    }
    return yield* loadFromFile
  })

  return ConfigStore.of({
    load,
    exists: fs.exists(configPath).pipe(wrapPlatformError("Could not inspect the Clodo configuration")),
    save: (config) => Effect.gen(function* () {
      yield* fs.makeDirectory(configDirectory, { recursive: true, mode: 0o700 }).pipe(
        wrapPlatformError("Could not create the Clodo configuration directory")
      )
      yield* fs.writeFileString(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 }).pipe(
        wrapPlatformError("Could not save the Clodo configuration")
      )
    }),
    remove: Effect.gen(function* () {
      const fileExists = yield* fs.exists(configPath).pipe(wrapPlatformError("Could not inspect the Clodo configuration"))
      if (fileExists) {
        yield* fs.remove(configPath).pipe(wrapPlatformError("Could not remove the Clodo configuration"))
      }
    })
  })
}))

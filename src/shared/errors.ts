import { Schema } from "effect"

export class ConfigError extends Schema.TaggedError<ConfigError>()("ConfigError", {
  message: Schema.String
}) {}

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  message: Schema.String
}) {}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  message: Schema.String
}) {}

export class RelayError extends Schema.TaggedError<RelayError>()("RelayError", {
  status: Schema.Number,
  message: Schema.String,
  retryable: Schema.Boolean
}) {}

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  operation: Schema.String,
  message: Schema.String
}) {}

export class ClodoError extends Schema.TaggedError<ClodoError>()("ClodoError", {
  status: Schema.Number,
  message: Schema.String,
  retryable: Schema.Boolean,
  requestId: Schema.optionalKey(Schema.String)
}) {}

export class WebhookError extends Schema.TaggedError<WebhookError>()("WebhookError", {
  message: Schema.String
}) {}

import { Effect } from "effect"
import { StorageError } from "../shared/errors.js"
import type { JobStatus } from "../shared/schemas.js"

interface DeviceRow {
  readonly id: string
  readonly label: string
  readonly token_hash: string
  readonly created_at: string
  readonly last_seen_at: string | null
  readonly revoked_at: string | null
}

interface JobRow {
  readonly id: string
  readonly created_by_device_id: string
  readonly clodo_job_id: string | null
  readonly kind: string
  readonly status: JobStatus
  readonly credits_cap: number | null
  readonly request_json: string
  readonly result_json: string | null
  readonly error_json: string | null
  readonly clodo_request_id: string | null
  readonly webhook_delivery_id: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly expires_at: string
}

const storageEffect = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new StorageError({
        operation,
        message: cause instanceof Error ? cause.message : String(cause)
      })
  })

export const makeRepository = (db: D1Database) => ({
  createDevice: (device: { id: string; label: string; tokenHash: string; now: string }) =>
    storageEffect("createDevice", async () => {
      await db.prepare(
        "INSERT INTO devices (id, label, token_hash, created_at) VALUES (?, ?, ?, ?)"
      ).bind(device.id, device.label, device.tokenHash, device.now).run()
    }),

  findDevice: (tokenHash: string) =>
    storageEffect("findDevice", () =>
      db.prepare(
        "SELECT id, label, token_hash, created_at, last_seen_at, revoked_at FROM devices WHERE token_hash = ? AND revoked_at IS NULL"
      ).bind(tokenHash).first<DeviceRow>()
    ),

  touchDevice: (id: string, now: string) =>
    storageEffect("touchDevice", async () => {
      await db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(now, id).run()
    }),

  revokeDevice: (id: string, now: string) =>
    storageEffect("revokeDevice", async () => {
      await db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").bind(now, id).run()
    }),

  createJob: (job: {
    id: string
    deviceId: string
    kind: string
    creditsCap: number | null
    requestJson: string
    now: string
    expiresAt: string
  }) => storageEffect("createJob", async () => {
    await db.prepare(
      "INSERT INTO jobs (id, created_by_device_id, kind, status, credits_cap, request_json, created_at, updated_at, expires_at) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)"
    ).bind(
      job.id,
      job.deviceId,
      job.kind,
      job.creditsCap,
      job.requestJson,
      job.now,
      job.now,
      job.expiresAt
    ).run()
  }),

  attachClodoJob: (jobId: string, clodoJobId: string, requestId: string | null, now: string) =>
    storageEffect("attachClodoJob", async () => {
      await db.prepare(
        "UPDATE jobs SET clodo_job_id = ?, clodo_request_id = ?, updated_at = ? WHERE id = ?"
      ).bind(clodoJobId, requestId, now, jobId).run()
    }),

  findJob: (jobId: string) =>
    storageEffect("findJob", () => db.prepare("SELECT * FROM jobs WHERE id = ?").bind(jobId).first<JobRow>()),

  findJobByClodoId: (clodoJobId: string) =>
    storageEffect("findJobByClodoId", () =>
      db.prepare("SELECT * FROM jobs WHERE clodo_job_id = ?").bind(clodoJobId).first<JobRow>()
    ),

  completeJob: (input: {
    clodoJobId: string
    status: JobStatus
    resultJson: string | null
    errorJson: string | null
    deliveryId: string | null
    now: string
  }) => storageEffect("completeJob", async () => {
    await db.prepare(
      "UPDATE jobs SET status = ?, result_json = ?, error_json = ?, webhook_delivery_id = COALESCE(webhook_delivery_id, ?), updated_at = ? WHERE clodo_job_id = ? AND (webhook_delivery_id IS NULL OR webhook_delivery_id = ?)"
    ).bind(
      input.status,
      input.resultJson,
      input.errorJson,
      input.deliveryId,
      input.now,
      input.clodoJobId,
      input.deliveryId
    ).run()
  }),

  failJob: (jobId: string, errorJson: string, requestId: string | null, now: string) =>
    storageEffect("failJob", async () => {
      await db.prepare(
        "UPDATE jobs SET status = 'failed', error_json = ?, clodo_request_id = ?, updated_at = ? WHERE id = ?"
      ).bind(errorJson, requestId, now, jobId).run()
    }),

  deleteExpiredJobs: (now: string) =>
    storageEffect("deleteExpiredJobs", async () => {
      await db.prepare("DELETE FROM jobs WHERE expires_at < ?").bind(now).run()
    })
})

export type Repository = ReturnType<typeof makeRepository>
export type { DeviceRow, JobRow }

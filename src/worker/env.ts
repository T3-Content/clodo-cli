export interface Env {
  readonly DB: D1Database
  readonly CLODO_API_KEY: string
  readonly CLODO_WEBHOOK_SECRET: string
  readonly ENROLLMENT_TOKEN: string
  readonly TOKEN_PEPPER: string
  readonly MAX_JOB_CREDITS?: string
}

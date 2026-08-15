---
name: clodo
description: Find and enrich developer-relations and technical contacts with the Clodo CLI. Use for company contact research, lead discovery, professional profile lookup, work-email lookup, or phone enrichment.
---

# Clodo

Use the `clodo` command through the terminal. Treat its JSON output as the source of truth. Never read, print, or modify Clodo's local credential file.

## Prerequisites

- Require `clodo` on `PATH`.
- Run `clodo status --json` before the first operation in a session.
- If status says the device is not logged in, ask the user to run `clodo login --relay <url>` interactively. Never request or handle the enrollment token.

## Research workflow

1. Turn the user's goal into a specific natural-language query. Include company, role family, geography, and useful exclusions.
2. Start with People Search at its minimum 25-credit cap:

   ```bash
   clodo search "developer relations leaders at Acme" --mode people --limit 25 --max-credits 25 --json
   ```

3. Inspect the returned `status`, `result`, and `error`. If the job is still running, poll it:

   ```bash
   clodo jobs get <job-id> --wait --json
   ```

4. Continue a completed People Search without duplicates only when more results are useful:

   ```bash
   clodo continue <job-id> --limit 25 --max-credits 25 --json
   ```

5. Enrich only the selected contacts. Use the strongest identifiers available:

   ```bash
   clodo enrich email --first Ada --last Lovelace --domain example.com --json
   clodo enrich url --email ada@example.com --json
   clodo enrich profile --url https://www.linkedin.com/in/example --json
   ```

6. Summarize the contacts with evidence from the result. Keep unknown fields unknown; do not invent titles, emails, or profile URLs.

## Search modes and costs

- `people`: one credit per requested result, minimum 25 and maximum 100.
- `deep`: 200 credits with `--depth standard`; 400 with `--depth extended`.
- `agentic`: requires an explicit `--max-credits` from 300 to 2,000 and supports `--target` up to 50.
- `phone`: costs 50 credits and requires `--max-credits 50`.
- Email, profile URL, and professional profile enrichments are synchronous. The relay enforces the provider's configured limits.

Use People Search by default. Before Deep Search, Agentic Search, or phone enrichment, state the credit cap and get explicit user approval unless the user already requested that exact operation and cap.
Never exceed the relay's `maxJobCredits` value returned by `clodo status --json`.

## Commands

```bash
clodo status --json
clodo search "<query>" --mode people --limit 25 --max-credits 25 --json
clodo search "<query>" --mode deep --depth standard --max-credits 200 --json
clodo search "<query>" --mode agentic --target 25 --max-credits 300 --json
clodo continue <completed-people-job-id> --limit 25 --max-credits 25 --json
clodo enrich email --first <first> --last <last> --domain <domain> --json
clodo enrich url --email <email> --json
clodo enrich profile --url <profile-url> --json
clodo enrich phone --url <profile-url> --max-credits 50 --json
clodo jobs get <job-id> --json
clodo jobs cancel <agentic-job-id> --json
```

Add `--no-wait` to asynchronous search or phone commands when background submission is preferable. Record the returned local job ID for later polling.

## Guardrails

- Do not use raw Clodo API keys or call Clodo directly. Use the relay-backed CLI.
- Do not expose device tokens, enrollment tokens, config paths, or webhook secrets.
- Do not run outreach or send email. This tool intentionally supports read-only research and enrichment only.
- Do not silently increase a credit cap after validation fails.
- Report failed jobs and their returned error plainly; do not retry non-retryable errors.

## Verification

- Confirm command exit status is zero.
- Confirm JSON parses and the returned job reaches `completed` before using its `result`.
- Run `clodo status --json` after authentication errors. Ask the user to log in again if the device was revoked.

# 0017 — Summaries and the rollup scheduler

- Status: Accepted
- Date: 2026-12-14

## Context

AI-2 and AI-3 ask for daily summaries each night and weekly summaries each Monday, in every user's own timezone, built hierarchically (days from entry insights, weeks from days) so rollups never re-read transcripts. Summaries go stale when entries change. The free-tier budget is small, so a rollup must never run twice for the same input, and a user editing an old entry all afternoon must not cost a call per edit.

## Decision

- **One sweep, every 15 minutes.** `schedule_rollups` (maintenance queue) calls the SECURITY DEFINER function `due_rollups(now, lookback)` (migration 0009), which returns the due summaries for every user as ids and dates only. Each `daily_rollup` / `weekly_rollup` job then works under `withUser()` and RLS. Daily and weekly discovery share the sweep instead of two schedules.
- **When a summary is due.** A day is due once the user's local clock passes 02:00 after it, if the diary has AI on, the day has analysed entries and no fresh summary. A week (Monday–Sunday) is due after local Monday 03:00, once every analysed day in it has a fresh daily summary. Anything changed later is rebuilt at the next local 02:00 (days) or 03:00 (weeks), never during the day: at most one call per summary per night. The test is stateless (`date(local(last change) − 2 h) < date(local(now) − 2 h)`), so a sweep missed while the worker was down catches up on the next one.
- **Lookback.** Only the last 14 days are swept automatically. Older days (an import, a long backdated entry) are summarised on request.
- **Job ids** include the time of the latest change, so a sweep that finds the same work again enqueues nothing new, and new changes get a new job.
- **Staleness.** Changing an entry marks its daily summary and that day's weekly summary stale (`markDailySummariesStale`). The job creates the summary row (stale) before the model call; if the row is marked stale again during the call, the result is saved but stays stale.
- **Token savings.** Daily input is the entries' insights (summary, events, mood label, tags); weekly input is the daily summaries only. A day with one analysed entry is summarised from its insight, and a week with one summarised day from that day, with no AI call (`local@v1`). Mood averages and the week's mood trend are computed in code, not asked of the model. Rollups use the background lane; when every provider is out of budget the gateway defers the job to the next reset (`AI_DEFERRED`) instead of failing it.
- **Content** is JSON (`summaryContentSchema`), encrypted in `summaries.content_enc` (`SUMMARY_FIELDS`). `GET /summaries` lists a diary's daily or weekly summaries; the day page carries the structured daily summary.
- **Regenerate (AI-7).** `POST /summaries/regenerate` checks there is something to summarise, charges the `regenerate_summary` quota (5 a day, refunded if the request fails), marks the summary stale and emits `summary.regenerate_requested`, which the outbox relay turns into a rollup job straight away. Saving a summary emits `summary.ready`, sent to the user's clients over `GET /events`.

## Consequences

- Summaries scoped to all diaries (`diary_id` null) are not built yet; the schema and stale marking already allow them.
- A day whose entries are still waiting for analysis is summarised from those already analysed; when the rest finish, the day goes stale and is rebuilt the next night.
- A daily rollup that keeps failing holds back its week, by design: a week is never built from partial days.
- Demo reset and the backup trigger, listed with the scheduler in the build plan, wait for demo data (Phase 4) and backups (3.4).

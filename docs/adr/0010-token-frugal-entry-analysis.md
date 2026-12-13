# 0010 — Token-frugal entry analysis

- Status: Accepted
- Date: 2026-12-14

## Context

Every saved entry and every transcript should get a summary, events, a mood, tags and entities, and for some diary templates structured metrics. The free AI tiers allow a limited number of requests and tokens per day. Autosave writes a text entry many times a minute, many entries are a few lines long, and a 30-minute transcript is about 20k tokens. Spending one call per save, one per entry, or a whole transcript in one request would use the daily budget quickly.

## Decision

- **Analyse once per source.** The insight stores a `source_hash`: the entry's keyed `content_hash` for text, or a keyed fingerprint of the transcript for voice and video. A job whose source has the same hash, and whose insight is not stale, does nothing. Editing a transcript marks the insight stale.
- **Debounce typing.** `entry.text_changed` queues `analyze_entry` with a 2-minute delay and a BullMQ de-duplication key per entry (`reschedule`, `keepLastIfActive`). Each save pushes the run back, so a burst of saves runs one job 2 minutes after the last save. A save during a running job queues one more run.
- **Small entries stay local.** Under 40 words, a heuristic insight (the first sentence as the summary, no events, mood or tags) is saved with `prompt_version` `heuristic@v1`. No AI call is made.
- **Batch short text.** A text entry of 40–300 words is analysed together with up to 4 other text entries of the same diary and day that are also 40–300 words, `READY` and missing a current insight. One call returns one result per entry (`ref`), and every result is saved. Their own jobs then find them up to date.
- **Map-reduce long input.** Input estimated over 6,000 tokens (4 characters a token) is split into parts of about 3,000 tokens on sentence boundaries. Each part is condensed (`condense_part@v1`, 400 output tokens), and the joined notes are analysed. The split never makes more than 7 parts, so one entry costs at most 8 calls; parts grow if needed. Identical parts are answered by the gateway cache.
- **Short prompts and capped output.** `analyze_entry@v1` asks for compact JSON, caps output at 450 tokens per entry and is checked with Zod. Lists are trimmed and cut to their limits before checking, so long model output is not a failure. Text analysis runs in the gateway's `background` lane and media in `normal`.
- **Template hints.** A gym diary asks for workout metrics (`exercises`, `durationMinutes`), saved encrypted in the new `entry_insights.metrics_enc` column for v2 charts. Travel, startup and learning diaries get a one-line hint about which entities matter.
- **Storage.** Summary, events, entities and metrics are encrypted with the AI subkey. Tags, mood score and mood label stay plain so they can be filtered (see SPEC 14.6). Saving an insight marks the day's summaries stale and writes `entry.analyzed` (routed to indexing in phase 1.11).
- **Status.** Analysis is enrichment for text entries: they stay `READY` and a failed analysis does not fail them. Voice and video entries move `ANALYZING → EMBEDDING`, or to `FAILED` with `AI_OUTPUT_INVALID` when the output cannot be repaired. Without consent the gateway uses the local model; if none is configured, the entry moves on without an insight. Diaries with AI turned off are not analysed.

## Consequences

- A text insight appears about 2 minutes after the user stops typing.
- Batched entries share one prompt, so one entry's text can influence another's tags. Results are matched by `ref` and a missing own result is an error.
- Condensing loses detail from long transcripts. Search (1.11) works on the full transcript, not the insight.
- Heuristic insights have no mood or tags, so the mood charts skip very short entries.

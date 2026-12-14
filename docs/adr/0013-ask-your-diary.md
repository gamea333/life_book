# 0013 — Ask your diary: grounded answers on a small token budget

- Status: Accepted; follow-up questions superseded by 0016
- Date: 2026-12-14

## Context

"Ask your diary" answers questions such as "When did I first start the project?" from the user's own entries, with citations. It is the only feature that sends diary text to a larger cloud model, so each call must count: the free tier allows a few hundred Ask calls a day for everyone, and each user gets 20. Answers must not invent facts, and text from diaries with AI turned off must never be sent.

## Decision

- **Read the question with rules first.** A rule-based parser (English and common Hinglish) finds the strategy (`relevant`, `earliest` for "first/started", `latest` for "last time", `happiest`/`saddest`, `list` for "every time/how many times") and a date range ("this year", "last month", "in March 2026", "in March" = the latest March that has started, "last 7 days"), using the user's own date (their timezone). The range is intersected with the request's scope.
- **Retrieval reuses search.** Keyword search ORs the question's topic words (question, time and filler words removed), because ANDing a whole question matches nothing; vector search embeds the question locally. Chunks are fused with RRF. A chunk counts as evidence when it shares a topic word or its similarity is at least 0.80. At most 8 sources (≈2.5k tokens), at most 2 per entry. For `earliest`/`latest` the evidence is sorted by date, so source [1] is the first (or last) time. `happiest`/`saddest` read entry insights by mood score and send their summaries. Only diaries with AI on are read; locked and deleted content never is.
- **No model call when there is nothing to say.** No evidence → "I couldn't find this in your diaries." with the nearest entries. "Every time" questions → the matching entries in date order with a one-line count. Neither spends quota.
- **The model can still say no.** e5-small's similarities are compressed: an unrelated question ("what did the vet say about my cat?") can score 0.815 against a funding entry while a related one ("how is fundraising going?") scores 0.818. No threshold separates them, so passages above 0.80 go to the model, and `ask@v1` returns `{"answer", "found"}`; `found: false` becomes the not-found reply with those passages as nearest matches. Clearly unrelated questions (below 0.80, e.g. 0.74) cost nothing. This replaces SPEC 16.3's "fewer than 2 relevant chunks": one entry is often all the evidence a diary has.
- **Citations checked.** The prompt numbers the sources (`[n] date · voice note at 03:12 · "title"`) inside a `<sources>` block marked as data, not instructions. Markers for sources that do not exist are removed from the text; the citations returned are the valid numbers with entry, diary, date and playback time. An answer with no valid citation is returned with `grounded: false`.
- **Cache until the data changes.** Answers are cached in Redis for 7 days, encrypted with the user's key, under a hash of the prompt version, normalised question, scope, the user's date and a data version (counts and latest change times of the user's chunks, entries, insights and diaries, read under RLS). Any write changes the version, so an answer is never reused after the diaries change. Cache hits cost no quota.
- **Quotas.** Model calls charge the gateway's per-user `ask` quota (20 a day); when it is spent, 429 `AI_QUOTA_EXCEEDED` with `Retry-After`. Demo accounts are also limited per IP per UTC day (`DEMO_ASK_PER_IP_PER_DAY`, default 5). The endpoint itself allows 20 requests a minute per user.
- **Conversations.** Every exchange is stored: the conversation title and each message are encrypted (AI subkey); citations hold references only. A follow-up uses the conversation's scope unless it gives its own. Each question is answered on its own: earlier turns are not sent to the model (tokens). `GET /conversations`, `GET /conversations/{id}`, `DELETE /conversations/{id}`.

## Consequences

- Ambiguous questions spend one call to learn there is no answer.
- Follow-ups such as "and after that?" were not understood; ADR 0016 adds them.
- Clarifying "this project" across diaries (scenario S7) is left to the client's scope selector.
- The data version is computed per request (one small query); the cache cannot be warmed ahead for the demo account until demo data exists (DEMO-2).

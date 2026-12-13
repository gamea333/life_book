# 0011 — Local embeddings and hybrid search

- Status: Accepted
- Date: 2026-12-14

## Context

Search must find entries by meaning ("funding" should find "investors" and "raise") as well as by the exact words typed, including Hinglish and Devanagari. Diary text must not leave the server to be indexed, indexing must not spend the free AI budget, and a search has to answer in well under 300 ms on one small VM.

## Decision

- **Model in-process.** `multilingual-e5-small` (quantised int8 ONNX, 384 dimensions, ~118 MB) runs inside the worker and the API with `@huggingface/transformers` and ONNX Runtime. It replaces the Ollama embedding adapter from ADR 0008: one fewer service, and the model is small enough to keep in each process. Stored text is embedded as `passage: …`, searches as `query: …`, mean-pooled and normalised. The weights are downloaded once to `EMBEDDING_CACHE_DIR` (default `~/.cache/lifebook/models`; mount a volume in production) and loaded at start-up without blocking it.
- **Separate switch.** `EMBEDDING_MODE` (`local` or `fake`) chooses the real model or hash vectors. It defaults to `local` in real AI mode and `fake` otherwise, so tests never download the model by accident; development can run `local` while `AI_MODE=fake`, because local embeddings use no AI budget. Calls still go through the gateway (local route only, no consent needed, usage recorded).
- **One trigger.** `analyze_entry` writes `entry.analyzed` whenever its stage ends: with an insight, without one (no consent, nothing to analyse), or for a diary with AI turned off. That event queues `embed_entry`, debounced 5 seconds per entry. Text entries are therefore indexed about 2 minutes after typing stops (the analysis debounce), and once, not before and after analysis.
- **Chunks.** Entry text (title, body, note), transcript segments and the AI summary (not a heuristic one, which repeats the text) are cut into chunks of about 1,200 characters (~300 tokens, inside E5's 512-token window even for Devanagari) with ~200 characters of overlap, at sentence or segment boundaries. Transcript chunks keep the start and end times of their segments. Chunk text is encrypted (AI subkey, bound to the chunk id); the embedding and a `to_tsvector('simple', …)` are stored in clear, as SPEC 14.6 accepts. An entry's chunks are replaced in one transaction. Voice and video entries go `EMBEDDING → READY`; a final indexing failure sets `INDEXING_FAILED`. Text entries stay `READY` whatever happens.
- **Search.** `GET /v1/search` runs keyword search (`websearch_to_tsquery('simple', q)`, ranked by `ts_rank_cd`) and vector search (HNSW cosine, `hnsw.iterative_scan = relaxed_order` so filters cannot starve the result, `ef_search = 100`), 30 chunks each. Hybrid fuses them per entry with Reciprocal Rank Fusion (k = 60): each list counts an entry once, at its best chunk. The snippet comes from the best keyword chunk, or the best semantic one; only the chunks and titles returned are decrypted. Filters: diaries, date range, entry type. Deleted entries and locked or deleted diaries are excluded. If the model is unavailable, hybrid answers from keywords with `degraded: true`; semantic-only returns 503 `AI_UNAVAILABLE`. 60 searches a minute per user.

## Consequences

- The worker and API each hold the model in memory (about 150 MB more per process) and need ONNX Runtime's native library, so `@huggingface/transformers` is a direct dependency of both apps and is not bundled.
- The first start without a cached model needs network access for about a minute; until then indexing jobs retry and hybrid search answers from keywords.
- Changing the model makes stored vectors incompatible; every entry must be re-embedded.
- The `simple` text configuration has no stemming, so "investor" does not match "investors" by keyword; the vector side covers that.
- Measured (fixture set in `search.semantic.int.test.ts`, 14 labelled queries): MRR@10 keyword 0.214, semantic 0.806, hybrid 0.806. On 10,000 chunks (`search.bench.int.test.ts`), p95 over HTTP: keyword 13.5 ms, semantic 29.9 ms, hybrid 42.0 ms.

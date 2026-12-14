# 0016 — Ask follow-up questions

- Status: Accepted
- Date: 2026-12-14

## Context

ADR 0013 answered each Ask question on its own. People do not talk that way: "and after that?", "what about Arjun?", "why was he upset?" only make sense next to the previous turn, and no set of rules covers every phrasing. The fix must stay nearly free: a full extra call to the large Ask model per question would halve what the free tier allows.

## Decision

Three layers, cheapest first:

- **Context for the answer.** The last two turns of the conversation (question and answer, citation markers removed, answers cut to 400 characters, about 200 tokens) go to `ask@v2` inside a `<conversation>` block. Facts still come only from the sources.
- **Rewrite follow-ups with a small model.** A question in a conversation is treated as a follow-up when it is short (four words or fewer), opens like a continuation ("and", "why", "what about", "tell me more"), or points back ("he", "it", "that" — but not "this year"/"that week"; Hinglish "uske", "phir", "baad"). A follow-up goes to `rewrite_question@v1`, which returns a standalone question with the strategy and dates it implies (`{"question", "strategy", "from", "to"}`). That question then runs through the unchanged pipeline and is returned as `interpretedAs` so the user sees how it was read. The new `rewrite` purpose routes to Groq `llama-3.1-8b-instant`, then Gemini Flash-Lite, then the local model if configured: about 300 tokens in and 40 out, outside the user's Ask quota. First questions and stand-alone questions in a conversation make no rewrite call.
- **Free rules when no model can rewrite.** If rewriting fails (no consent, budget spent, outage, unusable reply), the previous turn's topic words are added to the search; "after that" searches from the day after the last cited date for the earliest match, "before that" up to the day before the first cited date for the latest, and "tell me more" repeats the previous question without the entries already cited. The answer model then reads the original question with the conversation.

The cache key uses the rewritten question, so a follow-up that rewrites to a question already answered is a cache hit; a follow-up read by the rules also keys on the conversation turns, because the bare question is ambiguous.

## Consequences

- A follow-up costs one small call more than before (none when the rewrite model is unavailable).
- The rewrite sees earlier answers, which quote diary content, so it needs the same consent as Ask.
- Detection errs towards "follow-up": a needless rewrite is cheap, a missed one answers the wrong question.
- `ai_purpose` gains `rewrite` (migration 0008).

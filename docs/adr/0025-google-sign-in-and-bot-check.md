# 0025 — Sign-in with Google, and a bot check

- Status: Accepted
- Date: 2026-12-22

## Context

The live demo cannot send email, so it has no accounts, only guests whose diaries last a day. Google sign-in gives lasting accounts without email: Google has already checked the address. The open forms also need protection from scripts (AUTH-8).

## Decision

- **Both are off until their keys are set**, on the API and the website. The website shows nothing about them otherwise.
- **Authorization code flow with PKCE, by hand.** It is one request to Google, so the `arctic` library was not added. The website makes the verifier and `state`, keeps them in the tab, and refuses an answer whose `state` it did not make. The API trades the code and checks who the ID token was issued by and for. Its signature is not checked, because it comes straight from Google over TLS.
- **People are found by Google's permanent id**, not by email. A first sign-in joins the account with the same email only if that account verified it (scenario A7): otherwise someone could register another person's address and wait.
- **New Google accounts work with `SIGN_UP=false`**, which only covers email sign-up.
- **Deleting without a password** needs a sign-in within the last 10 minutes. Guests are exempt.
- **Turnstile guards register, login, guest and forgot-password.** It stays invisible unless Cloudflare wants to ask something. If Cloudflare is down, requests go through and the rate limits still hold.

## Consequences

- Setting the Google keys on the live demo opens it to lasting accounts, which share its free storage and AI allowance.
- Phone apps need their own return address and a way to show the check (Phase 6).

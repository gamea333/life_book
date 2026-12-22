# When something is wrong

## 1. Find out what

| Look at                        | It tells you                                                          |
| ------------------------------ | --------------------------------------------------------------------- |
| `/readyz` on the API           | Which of Postgres, Redis and storage is down                          |
| Render → `lifebook-api` → Logs | Errors, each with a `reqId` that the website's error also carries     |
| Neon → Monitoring              | Whether the database is paused or out of its allowance                |
| `jobs_log` table               | Background jobs that failed, with an error code and never any content |

```sql
SELECT job_name, error_code, count(*), max(created_at)
FROM jobs_log WHERE status = 'failed' GROUP BY 1, 2 ORDER BY 4 DESC;
```

## 2. Common cases

- **The first visit takes a minute.** The free server was asleep. This is normal.
- **Entries stay unprocessed.** Restart the service in Render. On start it queues unfinished work again.
- **AI answers stop.** The free daily allowance is probably used up. Writing and recording keep working, and deferred work resumes by itself.
- **The demo is full.** Raise `GUEST_MAX_ACCOUNTS`, or wait for old demos to expire.

## 3. If a secret leaked

1. Replace it where it was issued, then in Render or Netlify:
   - `GROQ_API_KEY`, `GEMINI_API_KEY`, storage keys, database passwords: make a new one, then delete the old one.
   - `JWT_PRIVATE_KEY`: a new one signs everybody out of their current session; they continue by refreshing.
   - `WEB_PROXY_SECRET`: change it in Render and Netlify together.
   - `KEK_V1`: follow [rotate-master-key.md](rotate-master-key.md). Someone who has both the key and a copy of the database can read that copy, whatever you do afterwards.
2. If it is in git, replacing it is what counts. Removing it from history does not make it secret again.
3. Read `audit_log` for sign-ins and exports you cannot explain.

## 4. Afterwards

Write down what happened, how it was noticed and what will stop it next time. Never paste diary content, keys or tokens into an issue.

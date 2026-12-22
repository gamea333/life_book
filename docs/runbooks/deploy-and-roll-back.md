# Deploy and roll back

## Deploy

Push to `main`. Nothing else is needed.

1. GitHub runs CI. If it fails, nothing is deployed.
2. Render builds `infra/render/Dockerfile`. The new container applies database migrations, then starts the API and worker.
3. Netlify builds the website, but only when a push changes it.

Check it:

- `https://lifebook-api-p2vn.onrender.com/readyz` answers `ready`.
- The website starts a demo and saves an entry.

A push that changes both can put the website live before the API. Make API changes work with the previous website for a few minutes.

## Roll back

| What broke | What to do                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| API/worker | Render → `lifebook-api` → Events → the last good deploy → **Rollback**. This switches off auto-deploy. |
| Website    | Netlify → Deploys → the last good deploy → **Publish deploy**. This locks publishing to that deploy.   |

Then revert the commit on `main` (`git revert <commit>`), push, and switch auto-deploy and auto-publishing back on.

Migrations are not undone. Each one must therefore work with the code before it: add first, and remove only in a later release. If a migration itself fails, the new container never starts and the old one keeps serving. Fix it with a new migration.

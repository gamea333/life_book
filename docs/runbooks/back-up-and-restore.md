# Back up and restore

The live demo has no scheduled backups: every account in it is deleted after 24 hours. Neon can also restore the database to a recent moment (Neon → Backup & Restore). Take a backup by hand before a risky change.

A database backup holds encrypted diaries. It is unreadable without the master key (`KEK_V<n>`), so never keep the two together. Recordings are in the storage bucket and are not part of it.

## Back up

```bash
docker run --rm -e PGURL="$DATABASE_OWNER_URL" -v "$PWD":/backup pgvector/pgvector:pg18 \
  sh -c 'pg_dump --format=custom --no-owner --file=/backup/lifebook.dump "$PGURL"'
```

## Restore

Into an empty database, never over the live one. Create the application's role first, because it is not part of the dump:

```bash
docker run --rm -e PGURL="$NEW_OWNER_URL" -v "$PWD":/backup pgvector/pgvector:pg18 sh -c '
  psql "$PGURL" -c "CREATE ROLE lifebook_app NOLOGIN" ;
  pg_restore --no-owner --exit-on-error --dbname="$PGURL" /backup/lifebook.dump'
```

Then point `DATABASE_OWNER_URL` and `DATABASE_URL` at the new database and deploy: the start-up script gives the role its password. Check `/readyz`, sign in and open an old entry. If it opens, the master key matches.

Delete the dump file afterwards.

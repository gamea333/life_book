# Rotate the master key (KEK)

The master key encrypts each account's own key. Rotating it re-encrypts those small keys only, so it takes seconds and nothing goes offline.

1. Make a new key and keep a copy in a password manager. **Without it every diary is unreadable.**

   ```bash
   openssl rand -base64 32
   ```

2. In Render, add it as `KEK_V2` and keep `KEK_V1`. Set `KEK_CURRENT_VERSION` to `2` and deploy. New accounts now use version 2, and older ones still open with version 1.

3. Move existing accounts, from a terminal where `DATABASE_OWNER_URL`, `KEK_V1`, `KEK_V2` and `KEK_CURRENT_VERSION=2` are set:

   ```bash
   pnpm --filter @lifebook/db rotate-kek
   ```

   It must end with `0 left`. It is safe to stop and run again.

4. Remove `KEK_V1` from Render and deploy. Keep it in the password manager for as long as a database backup from before the rotation exists.

-- Store timezones under their current IANA names. Browsers report some old aliases
-- (Asia/Calcutta) that Postgres images without the legacy tz links reject, and one unknown
-- name breaks the rollup schedule for every user. New values are canonicalised by the API.
UPDATE "users" AS u SET "timezone" = m.canonical
FROM (VALUES
  ('Africa/Asmera', 'Africa/Asmara'),
  ('America/Buenos_Aires', 'America/Argentina/Buenos_Aires'),
  ('America/Catamarca', 'America/Argentina/Catamarca'),
  ('America/Cordoba', 'America/Argentina/Cordoba'),
  ('America/Godthab', 'America/Nuuk'),
  ('America/Indianapolis', 'America/Indiana/Indianapolis'),
  ('America/Jujuy', 'America/Argentina/Jujuy'),
  ('America/Louisville', 'America/Kentucky/Louisville'),
  ('America/Mendoza', 'America/Argentina/Mendoza'),
  ('Asia/Calcutta', 'Asia/Kolkata'),
  ('Asia/Katmandu', 'Asia/Kathmandu'),
  ('Asia/Rangoon', 'Asia/Yangon'),
  ('Asia/Saigon', 'Asia/Ho_Chi_Minh'),
  ('Atlantic/Faeroe', 'Atlantic/Faroe'),
  ('Europe/Kiev', 'Europe/Kyiv'),
  ('Pacific/Enderbury', 'Pacific/Kanton'),
  ('Pacific/Ponape', 'Pacific/Pohnpei'),
  ('Pacific/Truk', 'Pacific/Chuuk'),
  ('Etc/UTC', 'UTC'),
  ('Etc/GMT', 'UTC')
) AS m(alias, canonical)
WHERE u."timezone" = m.alias;--> statement-breakpoint
-- Anything else Postgres does not know falls back to UTC rather than breaking the schedule.
UPDATE "users" SET "timezone" = 'UTC'
WHERE "timezone" NOT IN (SELECT "name" FROM pg_timezone_names);

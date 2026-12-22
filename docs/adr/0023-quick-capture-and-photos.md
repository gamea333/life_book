# 0023 — Quick capture on the home page, photo entries and Indian time

- Status: Accepted
- Date: 2026-12-22

## Context

Saving anything took several steps: choose a diary, open today's page, choose how to add an entry, then add it. People also wanted to save a picture with a few words. Dates and times followed each device's timezone.

## Decision

- **Capture comes first.** The home page opens on today with the first unlocked diary chosen, and three buttons: Write, Voice note, Photo. Each works on the spot. The date and time are filled in. Diaries are listed below.
- **A photo is a text entry with a picture.** The caption is stored as the entry's text, so editing, analysis, search, Ask and export work as they do for written entries. Only the caption goes to AI; the picture never does.
- **Photos are redrawn twice.** The browser shrinks the picture to 2048 pixels and sends an upright JPEG, which drops the location and handles any format the browser can show. The worker checks it, draws it again and stores it encrypted, because a client cannot be trusted to have removed anything.
- **Indian time everywhere.** The web app uses Asia/Kolkata for "today", for times it shows and for the offset it records, whatever the device is set to. The timezone setting is gone from the web app. The API keeps its per-user timezone, which new accounts and guests get as Asia/Kolkata.

## Consequences

- Someone outside India sees Indian dates and times.
- Photos count towards a guest's 60 entries and 100 MB, not the 5 recordings, as they use no speech recognition.
- The original full-size photo is not kept.
- A picture this browser cannot open (HEIC outside Safari, for example) is refused with an explanation.

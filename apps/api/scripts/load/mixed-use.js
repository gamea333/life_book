/* global __ENV, __VU */
// Runs inside k6 (see ../load-test.ts), not Node. Each virtual user is a guest with an address of
// their own who opens pages, autosaves entries, searches, and now and then starts an upload.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';

const API = __ENV.API_URL;
const DAY = new Date().toISOString().slice(0, 10);
const USERS = 60;

export const options = {
  scenarios: {
    mixed: {
      executor: 'constant-arrival-rate',
      rate: 100,
      timeUnit: '1s',
      duration: __ENV.DURATION,
      preAllocatedVUs: USERS,
      maxVUs: 200,
    },
  },
  thresholds: {
    // Signing in is measured apart: it happens once per user.
    'http_req_duration{kind:use}': ['p(95)<200'],
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    dropped_iterations: ['count==0'],
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );
const address = () => `10.0.${Math.floor(__VU / 250)}.${(__VU % 250) + 1}`;

let me;
const params = (name, kind = 'use') => ({
  tags: { name, kind },
  headers: {
    'content-type': 'application/json',
    'x-forwarded-for': address(),
    ...(me && { authorization: `Bearer ${me.token}` }),
  },
});

function signIn() {
  const res = http.post(
    `${API}/v1/auth/guest`,
    JSON.stringify({
      timezone: 'Asia/Kolkata',
      aiConsent: true,
      device: { name: 'k6', platform: 'android' },
    }),
    params('sign in', 'sign-in'),
  );
  me = { token: res.json('accessToken'), entries: [], uploads: 0 };
  me.diaryId = http.get(`${API}/v1/diaries`, params('sign in', 'sign-in')).json('items.0.id');
}

function save(entry) {
  const words = `${exec.scenario.iterationInTest} walked by the lake and wrote a little.`;
  const res = http.put(
    `${API}/v1/entries/${entry.id}`,
    JSON.stringify({
      diaryId: me.diaryId,
      type: 'text',
      entryDate: DAY,
      recordedAt: new Date().toISOString(),
      tzOffsetMinutes: 330,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
      },
      ...(entry.version && { version: entry.version }),
    }),
    params('save entry'),
  );
  if (check(res, { saved: (r) => r.status === 200 })) entry.version = res.json('version');
}

function startUpload() {
  me.uploads += 1;
  const res = http.post(
    `${API}/v1/uploads`,
    JSON.stringify({
      entryId: uuid(),
      diaryId: me.diaryId,
      type: 'audio',
      entryDate: DAY,
      recordedAt: new Date().toISOString(),
      tzOffsetMinutes: 330,
      mime: 'audio/webm',
      sizeBytes: 200000,
    }),
    params('start upload'),
  );
  check(res, { 'upload started': (r) => r.status === 201 });
}

const read = (path, name) =>
  check(http.get(`${API}${path}`, params(name)), { [name]: (r) => r.status === 200 });

export default function mixedUse() {
  if (!me) signIn();
  const dice = Math.random();
  if (dice < 0.3) {
    // Mostly autosaves of the same few entries, as when someone is typing.
    if (me.entries.length < 10) me.entries.push({ id: uuid() });
    save(me.entries[Math.floor(Math.random() * me.entries.length)]);
  } else if (dice < 0.31 && me.uploads < 4) startUpload();
  else if (dice < 0.36) read('/v1/search?q=lake', 'search');
  else if (dice < 0.71) read(`/v1/diaries/${me.diaryId}/pages/${DAY}`, 'day page');
  else if (dice < 0.86) read('/v1/diaries', 'diaries');
  else if (dice < 0.95) read(`/v1/diaries/${me.diaryId}/pages?from=${DAY}&to=${DAY}`, 'calendar');
  else read('/v1/sync?limit=100', 'sync');
}

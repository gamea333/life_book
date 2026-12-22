import { INSIGHT_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import type { AskResponse, ConversationResponse } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, textDoc } from '../../../test/content-helpers';
import { indexChunks } from '../../../test/search-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { diaries, entryInsights, messages, users } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  config: { DEMO_ASK_PER_IP_PER_DAY: '2' },
});
afterAll(close);
// Provider rate limits are real even with fake models; each test starts with a fresh minute.
// Only those: the Redis is shared with other test files, whose users' quotas must stay intact.
async function freshMinute() {
  const limits = await services.redis.keys('ai:limit:*');
  if (limits.length > 0) await services.redis.del(...limits);
}
afterEach(freshMinute);

/** The fake model that answers Ask (first on the `ask` route). */
const model = services.gateway.control('gemini_flash');

/** A consenting user with a "startup journey" diary, as on the demo account. */
async function asker({ consent = true } = {}) {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const token = session.accessToken;
  await owner.db.update(users).set({ aiConsent: consent }).where(eq(users.id, userId));
  const diary = await createDiary(app, token, { name: 'Startup journey' });
  const write = async (text: string, entryDate: string, diaryId = diary.id) => {
    const entry = await createEntry(app, token, diaryId, { content: textDoc(text), entryDate });
    await indexChunks({ owner, services }, userId, entry.id, [{ text }]);
    return entry.id;
  };
  const askRaw = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/v1/ask', headers: bearer(token), payload: body });
  const askQ = async (question: string, extra: Record<string, unknown> = {}) => {
    const res = await askRaw({ question, ...extra });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<AskResponse>();
  };
  return { userId, token, diary, write, askRaw, ask: askQ };
}

async function startupJourney() {
  const me = await asker();
  const kickoff = await me.write(
    'Kicked off the project with Arjun and wrote the first plan.',
    '2026-03-10',
  );
  const demo = await me.write('The project demo for investors went really well.', '2026-05-02');
  const launch = await me.write('Launch day for the project, we shipped it!', '2026-07-20');
  await me.write('Leg day at the gym, squats and lunges.', '2026-04-01');
  return { ...me, kickoff, demo, launch };
}

describe('POST /v1/ask', () => {
  it('answers "when did I first start the project?" with the earliest date and a citation', async () => {
    const me = await startupJourney();
    const before = model.calls;
    const res = await me.ask('When did I first start the project?');

    expect(model.calls).toBe(before + 1);
    expect(res).toMatchObject({ kind: 'answer', grounded: true, cached: false, matches: [] });
    expect(res.citations[0]).toEqual({
      n: 1,
      entryId: me.kickoff,
      diaryId: me.diary.id,
      entryDate: '2026-03-10',
      startSec: null,
    });
    expect(res.answer).toContain('2026-03-10');
    expect(res.answer).toContain('[1]');
  });

  it('answers the latest time from the newest evidence', async () => {
    const me = await startupJourney();
    const res = await me.ask('When was the last time I wrote about the project?');
    expect(res.citations[0]?.entryId).toBe(me.launch);
  });

  it('says it could not find an answer without calling the model when evidence is weak', async () => {
    const me = await startupJourney();
    const before = model.calls;
    const res = await me.ask('What did the doctor say about my knee?');
    expect(model.calls).toBe(before);
    expect(res).toMatchObject({ kind: 'not_found', grounded: false, citations: [] });
    expect(res.answer).toMatch(/couldn't find/);

    const empty = await asker();
    const nothing = await empty.ask('When did I first start the project?');
    expect(nothing).toMatchObject({ kind: 'not_found', matches: [] });
    expect(model.calls).toBe(before);
  });

  it('strips citations to sources that do not exist', async () => {
    const me = await startupJourney();
    model.answer = () => JSON.stringify({ answer: 'You started in March [1][7], see also [12].' });
    try {
      const res = await me.ask('When did the project start?');
      expect(res.answer).toBe('You started in March [1], see also.');
      expect(res.citations.map((c) => c.n)).toEqual([1]);
      expect(res.grounded).toBe(true);

      model.answer = () => JSON.stringify({ answer: 'Probably in spring [9].' });
      const ungrounded = await me.ask('What was the project demo like?');
      expect(ungrounded).toMatchObject({
        answer: 'Probably in spring.',
        grounded: false,
        citations: [],
      });
    } finally {
      model.answer = undefined;
    }
  });

  it('turns the model saying the sources do not answer into not-found with the closest entries', async () => {
    const me = await startupJourney();
    model.answer = () => JSON.stringify({ answer: '', found: false });
    try {
      const res = await me.ask('What did Arjun think of the project?');
      expect(res).toMatchObject({ kind: 'not_found', grounded: false, citations: [] });
      expect(res.answer).toMatch(/couldn't find/);
      expect(res.matches.map((m) => m.entryId)).toContain(me.kickoff);
    } finally {
      model.answer = undefined;
    }
  });

  it('serves a repeated question from the cache until an entry is added', async () => {
    const me = await startupJourney();
    const first = await me.ask('When did I first start the project?');
    const calls = model.calls;

    const again = await me.ask('  when did I FIRST start the project ');
    expect(again).toMatchObject({ cached: true, answer: first.answer, citations: first.citations });
    expect(model.calls).toBe(calls);

    await me.write('Project retro with the team.', '2026-08-01');
    const fresh = await me.ask('When did I first start the project?');
    expect(fresh.cached).toBe(false);
    expect(model.calls).toBe(calls + 1);
  });

  it('keeps cached answers encrypted in Redis', async () => {
    const me = await startupJourney();
    await me.ask('When did I first start the project?');
    const keys = await services.redis.keys(`ask:${me.userId}:*`);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const stored = await services.redis.getBuffer(key);
      expect(stored?.toString('utf8')).not.toContain('Kicked off');
    }
  });

  it('lists every time without calling the model, oldest first', async () => {
    const me = await startupJourney();
    const before = model.calls;
    const res = await me.ask('Show every time I talked about the project');
    expect(model.calls).toBe(before);
    expect(res.kind).toBe('list');
    expect(res.matches.map((m) => m.entryId)).toEqual([me.kickoff, me.demo, me.launch]);
    expect(res.answer).toBe('Found 3 entries, from 2026-03-10 to 2026-07-20.');
  });

  it('answers "happiest" from the best-mood entries in range', async () => {
    const me = await startupJourney();
    const cipher = new UserCipher(me.userId, await services.keyService.getUserKeys(me.userId));
    const moods: [string, number, string][] = [
      [me.kickoff, 1, 'Excited about the new project.'],
      [me.launch, 2, 'Proud and happy: we launched.'],
      [me.demo, 0, 'Nervous before the demo.'],
    ];
    for (const [entryId, score, summary] of moods) {
      await owner.db.insert(entryInsights).values({
        entryId,
        userId: me.userId,
        summaryEnc: cipher.encrypt(INSIGHT_FIELDS.summary, entryId, summary),
        moodScore: score,
        moodLabel: score === 2 ? 'joyful' : 'calm',
        keyVersion: cipher.keyVersion,
      });
    }
    const res = await me.ask('When was I happiest in 2026?');
    expect(res.citations[0]).toMatchObject({ entryId: me.launch, entryDate: '2026-07-20' });

    const narrow = await me.ask('When was I happiest in May 2026?');
    expect(narrow.citations[0]?.entryId).toBe(me.demo);
  });

  it('never reads diaries with AI turned off', async () => {
    const me = await asker();
    const off = await createDiary(app, me.token, { name: 'Private' });
    await me.write('The secret project started today.', '2026-02-01', off.id);
    await owner.db.update(diaries).set({ aiEnabled: false }).where(eq(diaries.id, off.id));
    const before = model.calls;
    const res = await me.ask('When did the secret project start?');
    expect(res.kind).toBe('not_found');
    expect(res.matches).toEqual([]);
    expect(model.calls).toBe(before);
  });

  it('narrows to the scope given', async () => {
    const me = await startupJourney();
    const gym = await createDiary(app, me.token, { name: 'Gym' });
    const gymProject = await me.write(
      'Started a new gym project: 100 pushups a day.',
      '2026-01-05',
      gym.id,
    );
    const everywhere = await me.ask('When did I first start a project?');
    expect(everywhere.citations[0]?.entryId).toBe(gymProject);
    const scoped = await me.ask('When did I first start a project?', {
      scope: { diaryIds: [me.diary.id] },
    });
    expect(scoped.citations[0]?.entryId).toBe(me.kickoff);
    const dated = await me.ask('When did I first start a project?', {
      scope: { from: '2026-04-01', to: '2026-12-31' },
    });
    expect(dated.citations[0]?.entryId).toBe(me.demo);
  });

  it('needs AI consent to call the model, but not to say nothing was found', async () => {
    const me = await asker({ consent: false });
    await me.write('Kicked off the project.', '2026-03-10');
    const res = await me.askRaw({ question: 'When did the project start?' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
    expect((await me.ask('What did the doctor say?')).kind).toBe('not_found');
  });

  it('stops at the daily Ask quota with the reset time', async () => {
    const me = await startupJourney();
    for (let i = 1; i <= 20; i += 1) {
      // Twenty questions at once would meet the providers' per-minute limits first.
      if (i % 5 === 0) await freshMinute();
      await me.ask(`What happened with the project, part ${String(i)}?`);
    }
    const res = await me.askRaw({ question: 'What happened with the project, part 21?' });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    // Cached and evidence-free answers stay available.
    expect(
      (await me.askRaw({ question: 'What happened with the project, part 3?' })).statusCode,
    ).toBe(200);
    expect((await me.askRaw({ question: 'What did the doctor say?' })).statusCode).toBe(200);
  });

  it('limits a demo account per IP per day', async () => {
    const me = await startupJourney();
    await owner.db.update(users).set({ isDemo: true }).where(eq(users.id, me.userId));
    await me.ask('When did the project start?');
    await me.ask('What was the project demo like?');
    const res = await me.askRaw({ question: 'When was the project launched?' });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
    // A cached answer costs nothing, so it is still served.
    expect((await me.askRaw({ question: 'When did the project start?' })).statusCode).toBe(200);
  });

  it('validates the request', async () => {
    const me = await asker();
    expect((await me.askRaw({ question: '   ' })).statusCode).toBe(422);
    expect(
      (await me.askRaw({ question: 'x', scope: { from: '2026-05-01', to: '2026-01-01' } }))
        .statusCode,
    ).toBe(422);
    const missing = await me.askRaw({
      question: 'x',
      conversationId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('conversations', () => {
  it('keeps each exchange, encrypted, and continues a conversation in its scope', async () => {
    const me = await startupJourney();
    const gym = await createDiary(app, me.token, { name: 'Gym' });
    await me.write('Started a new gym project: 100 pushups a day.', '2026-01-05', gym.id);

    const first = await me.ask('When did I first start the project?', {
      scope: { diaryIds: [me.diary.id] },
    });
    const second = await me.ask('When did the project launch?', {
      conversationId: first.conversationId,
    });
    expect(second.conversationId).toBe(first.conversationId);
    // The follow-up kept the conversation's scope: the gym diary was not searched.
    expect(second.citations.every((c) => c.diaryId === me.diary.id)).toBe(true);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/conversations',
      headers: bearer(me.token),
    });
    expect(list.json()).toMatchObject({
      conversations: [
        {
          id: first.conversationId,
          title: 'When did I first start the project?',
          scope: { diaryIds: [me.diary.id] },
        },
      ],
    });

    const thread = await app.inject({
      method: 'GET',
      url: `/v1/conversations/${first.conversationId}`,
      headers: bearer(me.token),
    });
    const body = thread.json<ConversationResponse>();
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(body.messages[0]?.content).toBe('When did I first start the project?');
    expect(body.messages[1]).toMatchObject({ id: first.messageId, content: first.answer });
    expect(body.messages[1]?.citations).toEqual(first.citations);

    const rows = await owner.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, first.conversationId));
    for (const row of rows) expect(row.contentEnc.toString('utf8')).not.toContain('project');

    const other = await asker();
    const peek = await app.inject({
      method: 'GET',
      url: `/v1/conversations/${first.conversationId}`,
      headers: bearer(other.token),
    });
    expect(peek.statusCode).toBe(404);
    const hijack = await other.askRaw({ question: 'x', conversationId: first.conversationId });
    expect(hijack.statusCode).toBe(404);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/conversations/${first.conversationId}`,
      headers: bearer(me.token),
    });
    expect(removed.statusCode).toBe(204);
    const gone = await app.inject({
      method: 'GET',
      url: `/v1/conversations/${first.conversationId}`,
      headers: bearer(me.token),
    });
    expect(gone.statusCode).toBe(404);
  });
});

describe('follow-up questions', () => {
  const rewriter = services.gateway.control('groq_small');
  const rewriteModels = ['groq_small', 'gemini_lite', 'local_llm'].map((id) =>
    services.gateway.control(id),
  );

  it('rewrites "and after that?" with the small model and answers from the next entry', async () => {
    const me = await startupJourney();
    const first = await me.ask('When did I first start the project?');
    expect(first.citations[0]?.entryId).toBe(me.kickoff);

    let rewritePrompt = '';
    rewriter.answer = (request) => {
      rewritePrompt = request.prompt;
      return JSON.stringify({
        question: 'What happened with the project after 10 March 2026?',
        strategy: 'earliest',
        from: '2026-03-11',
        to: null,
      });
    };
    let answerPrompt = '';
    model.answer = (request) => {
      answerPrompt = request.prompt;
      return JSON.stringify({ answer: 'Next, on 2 May, the demo went well [1].', found: true });
    };
    try {
      const rewrites = rewriter.calls;
      const next = await me.ask('and after that?', { conversationId: first.conversationId });
      expect(rewriter.calls).toBe(rewrites + 1);
      expect(rewritePrompt).toContain('User: When did I first start the project?');
      expect(next).toMatchObject({
        kind: 'answer',
        interpretedAs: 'What happened with the project after 10 March 2026?',
      });
      expect(next.citations[0]).toMatchObject({ entryId: me.demo, entryDate: '2026-05-02' });
      // The answer model saw the conversation, without the old citation markers.
      expect(answerPrompt).toContain('<conversation>');
      expect(answerPrompt).toContain('User: When did I first start the project?');
      expect(answerPrompt).not.toMatch(/Assistant: [^\n]*\[1\]/);
    } finally {
      rewriter.answer = undefined;
      model.answer = undefined;
    }
  });

  it('falls back to free rules when no rewriting model is available', async () => {
    const me = await startupJourney();
    const first = await me.ask('When did I first start the project?');
    for (const control of rewriteModels) control.failAlways('rejected');
    try {
      const next = await me.ask('and after that?', { conversationId: first.conversationId });
      expect(next).toMatchObject({ kind: 'answer', interpretedAs: null });
      expect(next.citations[0]).toMatchObject({ entryId: me.demo, entryDate: '2026-05-02' });

      const before = await me.ask('Tell me more', { conversationId: first.conversationId });
      // "More" leaves out what the previous answer already showed.
      expect(before.citations.map((c) => c.entryId)).not.toContain(me.demo);
    } finally {
      for (const control of rewriteModels) control.heal();
    }
  });

  it('does not rewrite a question that stands on its own', async () => {
    const me = await startupJourney();
    const first = await me.ask('When did I first start the project?');
    const rewrites = rewriter.calls;
    const next = await me.ask('When was the project demo for investors?', {
      conversationId: first.conversationId,
    });
    expect(rewriter.calls).toBe(rewrites);
    expect(next.interpretedAs).toBeNull();
  });

  it('caches a rewritten follow-up like any question', async () => {
    const me = await startupJourney();
    rewriter.answer = () =>
      JSON.stringify({
        question: 'When did the project launch?',
        strategy: null,
        from: null,
        to: null,
      });
    try {
      const a = await me.ask('When did I first start the project?');
      await me.ask('and when did it launch?', { conversationId: a.conversationId });
      const calls = model.calls;
      const b = await me.ask('When did I first start the project?');
      const again = await me.ask('and when did it launch?', { conversationId: b.conversationId });
      expect(again.cached).toBe(true);
      expect(model.calls).toBe(calls);
    } finally {
      rewriter.answer = undefined;
    }
  });
});

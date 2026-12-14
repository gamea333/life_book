import { describe, expect, it } from 'vitest';
import { carryOver, isFollowUp, type Turn } from './follow-up';

const cite = (entryId: string, entryDate: string) => ({
  n: 1,
  entryId,
  diaryId: 'd',
  entryDate,
  startSec: null,
});

const previous: Turn = {
  question: 'When did I first start the project?',
  answer: 'On 10 March you kicked it off with Arjun [1].',
  citations: [cite('e1', '2026-03-10'), cite('e2', '2026-03-12')],
};

/** A small labelled set: how people continue a conversation, and how it is read. */
describe('isFollowUp', () => {
  it.each([
    'and after that?',
    'What about Arjun?',
    'why?',
    'Why was he so worried about it?',
    'Tell me more',
    'What else happened that week?',
    'and before that',
    'Uske baad kya hua?',
    'Did it go well?',
    'How did the demo go then?',
  ])('reads "%s" as a follow-up', (q) => {
    expect(isFollowUp(q)).toBe(true);
  });

  it.each([
    'When did I first go to the gym in Pune?',
    'What did the doctor say about my blood pressure in November?',
    'How many times did I cook biryani at home this year?',
  ])('reads "%s" as a new question', (q) => {
    expect(isFollowUp(q)).toBe(false);
  });
});

describe('carryOver', () => {
  it('reads "after that" as the next time after the last cited date, on the same topic', () => {
    expect(carryOver('and after that?', previous)).toEqual({
      question: 'project and after that?',
      strategy: 'earliest',
      from: '2026-03-13',
    });
    expect(carryOver('Uske baad kya hua?', previous)).toMatchObject({ from: '2026-03-13' });
  });

  it('reads "before that" as the last time before the first cited date', () => {
    expect(carryOver('What happened before that?', previous)).toEqual({
      question: 'project What happened before that?',
      strategy: 'latest',
      to: '2026-03-09',
    });
  });

  it('reads "tell me more" as the same question without the entries already cited', () => {
    expect(carryOver('Tell me more', previous)).toEqual({
      question: 'When did I first start the project?',
      excludeEntryIds: ['e1', 'e2'],
    });
  });

  it('otherwise searches the new question together with the previous topic', () => {
    expect(carryOver('What about Arjun?', previous)).toEqual({
      question: 'project What about Arjun?',
    });
  });

  it('works when the previous answer cited nothing', () => {
    expect(carryOver('and after that?', { ...previous, citations: [] })).toEqual({
      question: 'project and after that?',
      strategy: 'earliest',
    });
  });
});

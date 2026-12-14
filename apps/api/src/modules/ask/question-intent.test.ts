import { describe, expect, it } from 'vitest';
import { parseQuestionIntent } from './question-intent';

const TODAY = '2026-12-14'; // a Monday
const parse = (q: string) => parseQuestionIntent(q, TODAY);

describe('parseQuestionIntent', () => {
  it.each([
    ['When did I first start the project?', 'earliest'],
    ['When did we begin talking to investors', 'earliest'],
    ['Kab pehli baar gym gaya?', 'earliest'],
    ['When was the last time I went running?', 'latest'],
    ['What did I do most recently with Meera?', 'latest'],
    ['When was I happiest this year?', 'happiest'],
    ['What were my worst days?', 'saddest'],
    ['Show every time I talked about funding', 'list'],
    ['How many times did I skip the gym?', 'list'],
    ['What did the doctor say?', 'relevant'],
  ])('%s → %s', (question, strategy) => {
    expect(parse(question).strategy).toBe(strategy);
  });

  it('reads calendar phrases against the user’s today', () => {
    expect(parse('happiest this year').range).toEqual({ from: '2026-01-01', to: TODAY });
    expect(parse('trips last year').range).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(parse('what happened in March 2026').range).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(parse('what happened in Feb 2024').range).toEqual({
      from: '2024-02-01',
      to: '2024-02-29',
    });
    expect(parse('in 2025 what did I read').range).toEqual({
      from: '2025-01-01',
      to: '2025-12-31',
    });
    expect(parse('this month').range).toEqual({ from: '2026-12-01', to: TODAY });
    expect(parse('last month').range).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(parse('this week').range).toEqual({ from: TODAY, to: TODAY });
    expect(parse('last week').range).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(parse('yesterday').range).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(parse('in the last 7 days').range).toEqual({ from: '2026-12-08', to: TODAY });
    expect(parse('what did I eat').range).toBeNull();
  });

  it('takes "in March" as the latest March that has started', () => {
    expect(parse('in March').range).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(parseQuestionIntent('in March', '2026-02-10').range).toEqual({
      from: '2025-03-01',
      to: '2025-03-31',
    });
  });

  it('does not read "may" the verb as the month', () => {
    expect(parse('I may have mentioned the trip').range).toBeNull();
  });
});

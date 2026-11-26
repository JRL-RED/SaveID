import { describe, expect, it } from 'vitest';
import { when } from './ui';

describe('when', () => {
  const now = new Date(2026, 10, 26, 10, 30);
  it.each([
    [new Date(2026, 10, 26, 10, 29, 40), 'agora mesmo'],
    [new Date(2026, 10, 26, 14, 0), 'hoje, 14h00'],
    [new Date(2026, 10, 25, 9, 5), 'ontem, 9h05'],
    [new Date(2026, 10, 27, 14, 0), 'amanhã, 14h00'],
    [new Date(2026, 10, 20, 23, 59), '20/11, 23h59'],
    [new Date(2025, 11, 31, 8, 0), '31/12/2025, 8h00'],
  ])('%s → %s', (date, text) => expect(when(date, now)).toBe(text));
});

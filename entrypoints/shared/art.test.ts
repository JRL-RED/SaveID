import { describe, expect, it } from 'vitest';
import { validateAvatar } from 'open-bot-avatar';
import { avatars } from './art';

describe('avatars', () => {
  it.each(Object.entries(avatars))('%s é uma definição válida', (_, definition) => {
    expect(validateAvatar(definition)).toMatchObject({ ok: true });
  });
});

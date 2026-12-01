import { expect, test } from 'vitest';
import { t } from '../lib/i18n';

test('t returns the English message', () => {
  expect(t('extName')).toBe('Shortlister - Amazon Search, Cut to the Best');
});

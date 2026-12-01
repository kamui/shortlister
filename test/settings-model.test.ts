import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, type Settings } from '../lib/settings-model';
import source from '../lib/settings-model.ts?raw';

const custom: Settings = {
  enabled: false,
  minStars: 3.5,
  minRatings: 10,
  targetResults: 24,
  minResults: 0,
  fiveStar: { enabled: true, minPct: 60 },
  oneStar: { enabled: true, maxPct: 12 },
  hideSponsored: false,
  showUnrated: false,
  sortByScore: true,
};

test('imports nothing from WXT', () => {
  expect(source).not.toMatch(/['"](#imports|wxt(\/[^'"]*)?|@wxt-dev\/[^'"]*)['"]/);
});

describe('normalizeSettings', () => {
  test('has the documented limits', () => {
    expect(LIMITS).toEqual({
      stars: { min: 1, max: 5, step: 0.1 },
      ratings: { min: 0, max: 100000 },
      targetResults: { min: 1, max: 60 },
      minResults: { min: 0, max: 60 },
      pct: { min: 0, max: 100 },
    });
  });

  test('has the documented defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      enabled: true,
      minStars: 4.4,
      minRatings: 25,
      targetResults: 10,
      minResults: 3,
      fiveStar: { enabled: false, minPct: 70 },
      oneStar: { enabled: false, maxPct: 5 },
      hideSponsored: true,
      showUnrated: true,
      sortByScore: false,
    });
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  test('keeps a valid value in every field', () => {
    expect(normalizeSettings(custom)).toEqual(custom);
  });

  test('fills in whatever a partial object leaves out', () => {
    expect(normalizeSettings({ targetResults: 20, minRatings: 900, fiveStar: { enabled: true } })).toEqual({
      ...DEFAULT_SETTINGS,
      targetResults: 20,
      minRatings: 900,
      fiveStar: { enabled: true, minPct: 70 },
    });
  });

  test('enables stored data that is missing `enabled`', () => {
    const { enabled: _, ...stored } = custom;
    expect(normalizeSettings(stored)).toEqual({ ...custom, enabled: true });
  });

  test.each([
    { side: 'below', value: -1e9, end: 'min' as const },
    { side: 'above', value: 1e9, end: 'max' as const },
  ])('clamps numbers $side their limits', ({ value, end }) => {
    const result = normalizeSettings({
      minStars: value,
      minRatings: value,
      targetResults: value,
      minResults: value,
      fiveStar: { minPct: value },
      oneStar: { maxPct: value },
    });
    expect(result).toMatchObject({
      minStars: LIMITS.stars[end],
      minRatings: LIMITS.ratings[end],
      targetResults: LIMITS.targetResults[end],
      minResults: LIMITS.minResults[end],
      fiveStar: { minPct: LIMITS.pct[end] },
      oneStar: { maxPct: LIMITS.pct[end] },
    });
  });

  test('rounds stars to 0.1 and everything else to integers', () => {
    expect(
      normalizeSettings({
        minStars: 4.75,
        minRatings: 99.5,
        targetResults: 12.6,
        minResults: 2.2,
        fiveStar: { minPct: 66.7 },
        oneStar: { maxPct: 7.5 },
      }),
    ).toMatchObject({
      minStars: 4.8,
      minRatings: 100,
      targetResults: 13,
      minResults: 2,
      fiveStar: { minPct: 67 },
      oneStar: { maxPct: 8 },
    });
  });

  test.each(['5', null, true, NaN, Infinity, [], {}])('replaces a number given as %o with its default', (value) => {
    expect(
      normalizeSettings({
        minStars: value,
        minRatings: value,
        targetResults: value,
        minResults: value,
        fiveStar: { minPct: value },
        oneStar: { maxPct: value },
      }),
    ).toEqual(DEFAULT_SETTINGS);
  });

  test.each(['false', 0, 1, null, {}])('replaces a boolean given as %o with its default', (value) => {
    expect(
      normalizeSettings({
        enabled: value,
        fiveStar: { enabled: value },
        oneStar: { enabled: value },
        hideSponsored: value,
        showUnrated: value,
        sortByScore: value,
      }),
    ).toEqual(DEFAULT_SETTINGS);
  });

  test.each([null, 4, 'x'])('replaces a group given as %o with its defaults', (value) => {
    expect(normalizeSettings({ fiveStar: value, oneStar: value })).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  test.each([undefined, null, 0, 'settings', true, []])('returns the defaults for %o', (raw) => {
    expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });

  test('returns objects that do not share state with the defaults', () => {
    const result = normalizeSettings(null);
    expect(result.fiveStar).not.toBe(DEFAULT_SETTINGS.fiveStar);
  });
});

describe('normalizeSettings migrates the old { min, max } shape', () => {
  const { minStars: _stars, minRatings: _ratings, ...rest } = custom;

  test('keeps the stored minimums and drops the "Aim for" values', () => {
    const old = { ...rest, stars: { min: 3.5, max: 4.9 }, ratings: { min: 10, max: 2000 } };
    expect(normalizeSettings(old)).toStrictEqual(custom);
  });

  test('normalizes an old minimum like a new one', () => {
    expect(normalizeSettings({ stars: { min: 9, max: 9 }, ratings: { min: 10.4, max: 500 } })).toMatchObject({
      minStars: LIMITS.stars.max,
      minRatings: 10,
    });
  });

  test('never takes an "Aim for" value as the minimum', () => {
    expect(normalizeSettings({ stars: { max: 4.9 }, ratings: { max: 2000 } })).toStrictEqual(DEFAULT_SETTINGS);
  });

  test.each([null, 4, 'x', { min: '4' }])('replaces an old range given as %o with the default', (value) => {
    expect(normalizeSettings({ stars: value, ratings: value })).toStrictEqual(DEFAULT_SETTINGS);
  });

  test('prefers the new fields when both shapes are stored', () => {
    expect(
      normalizeSettings({ minStars: 4.0, minRatings: 100, stars: { min: 3.5, max: 4.9 }, ratings: { min: 10, max: 2000 } }),
    ).toMatchObject({ minStars: 4.0, minRatings: 100 });
  });
});

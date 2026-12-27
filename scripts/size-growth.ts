/** The label that lets a pull request grow past its allowance. `.github/workflows/size.yml` reads it. */
export const APPROVAL_LABEL = 'size-approved';

const ALLOWED_SHARE = 0.05;
/** For small files: 5% of the content CSS is only about 75 bytes. */
const ALLOWED_BYTES = 512;

export interface Measurement {
  item: string;
  bytes: number;
}

export interface Growth {
  item: string;
  baseline: number;
  bytes: number;
  change: number;
  allowed: number;
  over: boolean;
}

/** Compares each baseline item with the current one of the same name. Other current items are ignored. */
export function compareSizes(baseline: Measurement[], current: Measurement[]): Growth[] {
  return baseline.map(({ item, bytes: before }) => {
    const after = current.find((entry) => entry.item === item);
    if (!after) throw new Error(`no current size for ${item}`);
    const change = after.bytes - before;
    const allowed = Math.max(before * ALLOWED_SHARE, ALLOWED_BYTES);
    return { item, baseline: before, bytes: after.bytes, change, allowed, over: change > allowed };
  });
}

import { For, createMemo, createRenderEffect, createSignal, onCleanup } from 'solid-js';
import type { Range } from '../../lib/settings-model';

export const HOLD_DELAY_MS = 400;
export const HOLD_REPEAT_MS = 60;
export const TYPING_DEBOUNCE_MS = 400;
const THUMB_PX = 16;

type End = 'min' | 'max';

const parse = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));

export function NumberField(props: {
  id?: string;
  label?: string;
  value: number;
  limits: Range;
  disabled?: boolean;
  onValue(value: number, commit: boolean): void;
}) {
  let input!: HTMLInputElement;
  let committed = props.value;
  let repeat: ReturnType<typeof setTimeout> | undefined;
  let typed: ReturnType<typeof setTimeout> | undefined;

  const commit = (value: number) => {
    clearTimeout(typed);
    typed = undefined;
    props.onValue(value, true);
    committed = props.value;
  };
  const step = (delta: number) => {
    const next = Math.min(props.limits.max, Math.max(props.limits.min, Math.round(props.value) + delta));
    if (next === props.value) return false;
    input.value = String(next);
    commit(next);
    return true;
  };
  const stop = () => {
    clearTimeout(repeat);
    repeat = undefined;
  };
  const hold = (delta: number) => (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    stop();
    input.focus();
    const tick = (delay: number) => {
      repeat = step(delta) ? setTimeout(tick, delay, HOLD_REPEAT_MS) : undefined;
    };
    tick(HOLD_DELAY_MS);
  };
  onCleanup(() => {
    stop();
    clearTimeout(typed);
  });

  const stepper = (delta: number, atBound: () => boolean) => (
    <button
      type="button"
      tabindex="-1"
      aria-hidden="true"
      class={delta > 0 ? 'up' : 'down'}
      disabled={props.disabled || atBound()}
      onPointerDown={hold(delta)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    />
  );

  return (
    <span class="field" classList={{ disabled: props.disabled }}>
      <input
        ref={(el) => {
          input = el;
          // A field the user is clearing keeps its empty text while the store falls back to `committed`.
          createRenderEffect(() => {
            const value = props.value;
            const editing = el === document.activeElement;
            if (!editing || typed === undefined) committed = value;
            if (!editing || Number.isFinite(parse(el.value))) el.value = String(value);
          });
        }}
        id={props.id}
        type="number"
        aria-label={props.label}
        min={props.limits.min}
        max={props.limits.max}
        step={1}
        disabled={props.disabled}
        onBlur={stop}
        onInput={() => {
          const value = parse(input.value);
          if (!Number.isFinite(value)) return commit(committed);
          clearTimeout(typed);
          // The writer commits a typed value after the same delay, so it becomes what a cleared field restores.
          typed = setTimeout(() => {
            typed = undefined;
            committed = props.value;
          }, TYPING_DEBOUNCE_MS);
          props.onValue(value, false);
        }}
        onChange={() => {
          const value = parse(input.value);
          if (Number.isFinite(value)) commit(value);
          else input.value = String(props.value);
        }}
      />
      <span class="steps">
        {stepper(1, () => props.value >= props.limits.max)}
        {stepper(-1, () => props.value <= props.limits.min)}
      </span>
    </span>
  );
}

export function Switch(props: {
  id?: string;
  label?: string;
  labelledBy?: string;
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <input
      id={props.id}
      type="checkbox"
      role="switch"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
      checked={props.checked}
      onChange={(event) => props.onChange(event.currentTarget.checked)}
    />
  );
}

function nearestRung(ladder: readonly number[], value: number): number {
  let best = 0;
  ladder.forEach((rung, index) => {
    if (Math.abs(rung - value) < Math.abs(ladder[best]! - value)) best = index;
  });
  return best;
}

/** Two overlaid native ranges that step through `ladder`. A value off the ladder sits on its nearest rung. */
export function RangeSlider(props: {
  label: string;
  endLabels: Record<End, string>;
  readout: string;
  range: Range;
  ladder: readonly number[];
  valueText(value: number): string;
  onValue(end: End, value: number, commit: boolean): void;
}) {
  const last = () => props.ladder.length - 1;
  const position = (end: End) => nearestRung(props.ladder, props.range[end]);
  const lo = createMemo(() => position('min') / last());
  const hi = createMemo(() => position('max') / last());
  const [hovered, setHovered] = createSignal<End>('max');
  // Equal handles at either end can only separate one way, so that handle must be the one on top.
  const top = (): End => {
    if (lo() !== hi()) return hovered();
    if (hi() === 1) return 'min';
    return lo() === 0 ? 'max' : hovered();
  };

  const hover = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (event.buttons) return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const centre = (f: number) => left + THUMB_PX / 2 + (width - THUMB_PX) * f;
    setHovered(event.clientX < (centre(lo()) + centre(hi())) / 2 ? 'min' : 'max');
  };
  const read = (end: End, commit: boolean) => (event: Event & { currentTarget: HTMLInputElement }) =>
    props.onValue(end, props.ladder[Number(event.currentTarget.value)]!, commit);

  return (
    <div class="row range">
      <div class="label">
        {props.label}
        <span class="readout">{props.readout}</span>
      </div>
      <div class="slider" style={{ '--lo': lo(), '--hi': hi(), '--thumb': `${THUMB_PX}px` }} onPointerMove={hover}>
        <For each={['min', 'max'] as const}>
          {(end) => (
            <input
              type="range"
              classList={{ top: top() === end, aim: end === 'max' }}
              aria-label={props.endLabels[end]}
              aria-valuetext={props.valueText(props.range[end])}
              min={0}
              max={last()}
              value={position(end)}
              onInput={read(end, false)}
              onChange={read(end, true)}
            />
          )}
        </For>
      </div>
    </div>
  );
}

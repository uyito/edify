import { memo, useId, type CSSProperties } from 'react';
import type { GradeParams, SplitToning } from '../../shared/types';
import { DEFAULT_PARAMS, PARAM_RANGES, SPLIT_RANGES } from '../../shared/params';

type NumKey = keyof typeof PARAM_RANGES;
type SplitKey = keyof SplitToning;

interface SliderDef<K> {
  key: K;
  label: string;
  step?: number;
  hue?: boolean;
  track?: string;
}

const GROUPS: { title: string; items: SliderDef<NumKey>[] }[] = [
  {
    title: 'Light',
    items: [
      { key: 'exposure', label: 'Exposure', step: 0.05 },
      { key: 'contrast', label: 'Contrast' },
      { key: 'highlights', label: 'Highlights' },
      { key: 'shadows', label: 'Shadows' },
      { key: 'whites', label: 'Whites' },
      { key: 'blacks', label: 'Blacks' },
    ],
  },
  {
    title: 'Colour',
    items: [
      { key: 'temperature', label: 'Temperature', track: 'linear-gradient(90deg,#4f8bff,#d8d8d8,#ffb347)' },
      { key: 'tint', label: 'Tint', track: 'linear-gradient(90deg,#46c35a,#d8d8d8,#d25fd2)' },
      { key: 'vibrance', label: 'Vibrance' },
      { key: 'saturation', label: 'Saturation', track: 'linear-gradient(90deg,#808080,#ff5a5a)' },
    ],
  },
  {
    title: 'Effects',
    items: [
      { key: 'sharpness', label: 'Sharpness' },
      { key: 'backgroundBlur', label: 'Blur (adaptive mode)' },
      { key: 'fade', label: 'Fade' },
      { key: 'grain', label: 'Grain' },
      { key: 'vignette', label: 'Vignette' },
    ],
  },
];

const SPLIT: SliderDef<SplitKey>[] = [
  { key: 'shadowHue', label: 'Shadow hue', hue: true },
  { key: 'shadowSat', label: 'Shadow amount' },
  { key: 'highlightHue', label: 'Highlight hue', hue: true },
  { key: 'highlightSat', label: 'Highlight amount' },
  { key: 'balance', label: 'Balance' },
];

const HUE_TRACK = 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';

function fmt(v: number, step?: number): string {
  if (step && step < 1) return (v > 0 ? '+' : '') + v.toFixed(2);
  const r = Math.round(v);
  return r > 0 ? `+${r}` : String(r);
}

function Slider(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  def: number;
  track?: string;
  signed?: boolean;
  onChange: (v: number) => void;
}) {
  const { id, label, value, min, max, step = 1, def, track, signed = min < 0, onChange } = props;
  return (
    <div className="slider-row">
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <button
          type="button"
          className={`slider-val ${value !== def ? 'changed' : ''}`}
          onClick={() => onChange(def)}
          title="Reset"
          aria-label={`Reset ${label}`}
        >
          {signed ? fmt(value, step) : step < 1 ? value.toFixed(2) : Math.round(value)}
        </button>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        data-param={id.split('-').pop()}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(def)}
        className={track ? 'track-custom' : undefined}
        style={track ? ({ '--track': track } as CSSProperties) : undefined}
      />
    </div>
  );
}

interface Props {
  params: GradeParams;
  onChange: (p: GradeParams) => void;
}

export const FineTune = memo(function FineTune({ params, onChange }: Props) {
  const uid = useId();
  const set = <K extends NumKey>(k: K, v: number) => onChange({ ...params, [k]: v });
  const setSplit = (k: SplitKey, v: number) => onChange({ ...params, splitToning: { ...params.splitToning, [k]: v } });

  return (
    <div className="finetune">
      {GROUPS.map((g) => (
        <fieldset key={g.title} className="ft-group">
          <legend>{g.title}</legend>
          {g.items.map((it) => {
            const [min, max] = PARAM_RANGES[it.key];
            return (
              <Slider
                key={it.key}
                id={`${uid}-${it.key}`}
                label={it.label}
                value={params[it.key]}
                min={min}
                max={max}
                step={it.step}
                def={DEFAULT_PARAMS[it.key]}
                track={it.track}
                onChange={(v) => set(it.key, v)}
              />
            );
          })}
        </fieldset>
      ))}

      <fieldset className="ft-group">
        <legend>Split toning</legend>
        {SPLIT.map((it) => {
          const [min, max] = SPLIT_RANGES[it.key];
          return (
            <Slider
              key={it.key}
              id={`${uid}-${it.key}`}
              label={it.label}
              value={params.splitToning[it.key]}
              min={min}
              max={max}
              def={DEFAULT_PARAMS.splitToning[it.key]}
              track={it.hue ? HUE_TRACK : undefined}
              signed={it.key === 'balance'}
              onChange={(v) => setSplit(it.key, v)}
            />
          );
        })}
      </fieldset>

      <fieldset className="ft-group">
        <legend>Finish</legend>
        <label className="toggle">
          <input type="checkbox" checked={params.monochrome} onChange={(e) => onChange({ ...params, monochrome: e.target.checked })} />
          <span className="toggle-track" aria-hidden="true" />
          <span>Monochrome (black &amp; white)</span>
        </label>
        <Slider
          id={`${uid}-skinProtect`}
          label="Skin protection"
          value={params.skinProtect}
          min={0}
          max={100}
          def={DEFAULT_PARAMS.skinProtect}
          onChange={(v) => set('skinProtect', v)}
        />
        <Slider
          id={`${uid}-intensity`}
          label="Intensity"
          value={params.intensity}
          min={0}
          max={100}
          def={DEFAULT_PARAMS.intensity}
          onChange={(v) => set('intensity', v)}
        />
      </fieldset>
    </div>
  );
});

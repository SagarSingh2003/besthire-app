/**
 * Dual-thumb range slider for a preferred years-of-experience range.
 * Two native range inputs overlap; CSS only lets their thumbs receive pointer
 * events, so both are draggable and the thumbs can never cross.
 */
type Props = {
  min: number;
  max: number;
  step?: number;
  valueMin: number;
  valueMax: number;
  onChange: (min: number, max: number) => void;
};

export function ExperienceRangeSlider({
  min,
  max,
  step = 0.5,
  valueMin,
  valueMax,
  onChange,
}: Props) {
  const pct = (value: number) => ((value - min) / (max - min)) * 100;

  return (
    <div className="range-slider">
      <div className="range-rail" />
      <div
        className="range-fill"
        style={{ left: `${pct(valueMin)}%`, width: `${pct(valueMax) - pct(valueMin)}%` }}
      />
      <input
        type="range"
        aria-label="Minimum years of experience"
        min={min}
        max={max}
        step={step}
        value={valueMin}
        onChange={(event) => onChange(Math.min(Number(event.target.value), valueMax), valueMax)}
      />
      <input
        type="range"
        aria-label="Maximum years of experience"
        min={min}
        max={max}
        step={step}
        value={valueMax}
        onChange={(event) => onChange(valueMin, Math.max(Number(event.target.value), valueMin))}
      />
      <div className="range-labels">
        <span>{valueMin} yrs</span>
        <span>{valueMax === max ? `${max}+ yrs` : `${valueMax} yrs`}</span>
      </div>
    </div>
  );
}

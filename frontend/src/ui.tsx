type RingProps = {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  label?: string;
  labelSize?: number;
};

export function Ring({
  value,
  size = 54,
  stroke = 5,
  color = 'var(--rose)',
  track = '#f1d7d9',
  label,
  labelSize = 12,
}: RingProps) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const filled = (Math.min(100, Math.max(0, value)) / 100) * c;

  return (
    <svg
      className="brain-ring"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`${value}%`}
    >
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${c - filled}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={labelSize}
        fontWeight={600}
        fill="var(--ink)"
        fontFamily="Inter, sans-serif"
      >
        {label ?? `${value}%`}
      </text>
    </svg>
  );
}

export function Switch({ on }: { on: boolean }) {
  return <span className={`switch${on ? ' on' : ''}`} aria-hidden="true" />;
}

type ToggleProps = {
  on: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
};

/** Accessible on/off switch (role="switch") with the app's pill styling. */
export function Toggle({ on, onChange, label, disabled }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`toggle${on ? ' on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <Switch on={on} />
      <span className="toggle-label">{label}</span>
    </button>
  );
}

export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2c.6 4.9 3.1 7.4 8 8-4.9.6-7.4 3.1-8 8-.6-4.9-3.1-7.4-8-8 4.9-.6 7.4-3.1 8-8Z"
        fill="currentColor"
      />
      <path d="M19 15.5c.3 2 1.3 3 3.3 3.3-2 .3-3 1.3-3.3 3.3-.3-2-1.3-3-3.3-3.3 2-.3 3-1.3 3.3-3.3Z" fill="currentColor" opacity=".55" />
    </svg>
  );
}

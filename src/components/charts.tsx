import { useId } from 'react';
import { useI18n } from '../i18n';

export interface SeriesPoint {
  day: string;
  revenue: string;
}

/** Responsive area chart — pure SVG, no chart dependency. */
export function TrendChart({ data }: { data: SeriesPoint[] }) {
  const { intlLocale } = useI18n();
  const gradientId = useId().replace(/:/g, '');
  const width = 640;
  const height = 190;
  const padX = 8;
  const padY = 18;
  const values = data.map((point) => Number(point.revenue) / 100);
  const max = Math.max(...values, 1);
  const stepX = data.length > 1 ? (width - padX * 2) / (data.length - 1) : 0;

  const points = values.map((value, index) => {
    const x = padX + index * stepX;
    const y = height - padY - (value / max) * (height - padY * 2);
    return { x, y, value };
  });

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area = `${line} L${points[points.length - 1]?.x ?? padX},${height - padY} L${padX},${height - padY} Z`;
  const labels = [data[0], data[Math.floor(data.length / 2)], data[data.length - 1]].filter(Boolean);

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Revenue trend">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.42" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g className="chart-grid">
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line key={ratio} x1={padX} x2={width - padX} y1={padY + ratio * (height - padY * 2)} y2={padY + ratio * (height - padY * 2)} />
        ))}
      </g>
      {data.length > 1 ? (
        <>
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          {points.length > 0 ? (
            <circle cx={points[points.length - 1].x} cy={points[points.length - 1].y} r="4" fill="var(--accent-2)" stroke="var(--bg)" strokeWidth="2" />
          ) : null}
        </>
      ) : null}
      {labels.map((point) => {
        const index = data.indexOf(point);
        const x = padX + index * stepX;
        return (
          <text
            key={point.day}
            className="chart-label"
            x={x}
            y={height - 2}
            textAnchor={index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle'}
          >
            {new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric' }).format(new Date(point.day))}
          </text>
        );
      })}
    </svg>
  );
}

export function BarList({
  rows,
}: {
  rows: Array<{ label: string; value: number; formatted: string }>;
}) {
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <div className="bar-list">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="bar-row">
            <span className="truncate">{row.label}</span>
            <span className="mono muted">{row.formatted}</span>
          </div>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.max(3, (row.value / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const DONUT_COLORS = ['var(--accent)', 'var(--accent-2)', '#fbbf24', '#f472b6', '#34d399', '#a78bfa'];

export function Donut({
  slices,
  centerLabel,
  centerValue,
}: {
  slices: Array<{ label: string; value: number; formatted: string }>;
  centerLabel?: string;
  centerValue?: string;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="row" style={{ gap: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
      <svg width="150" height="150" viewBox="0 0 150 150" role="img" aria-label="Payment mix">
        <circle cx="75" cy="75" r={radius} fill="none" stroke="var(--border)" strokeWidth="16" />
        {total > 0
          ? slices.map((slice, index) => {
              const length = (slice.value / total) * circumference;
              const dash = `${Math.max(length - 2, 0)} ${circumference - Math.max(length - 2, 0)}`;
              const element = (
                <circle
                  key={slice.label}
                  cx="75"
                  cy="75"
                  r={radius}
                  fill="none"
                  stroke={DONUT_COLORS[index % DONUT_COLORS.length]}
                  strokeWidth="16"
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  strokeLinecap="round"
                  transform="rotate(-90 75 75)"
                />
              );
              offset += length;
              return element;
            })
          : null}
        <text x="75" y="70" textAnchor="middle" fill="var(--text)" fontSize="16" fontWeight="700">
          {centerValue ?? ''}
        </text>
        <text x="75" y="88" textAnchor="middle" fill="var(--muted)" fontSize="10">
          {centerLabel ?? ''}
        </text>
      </svg>
      <div className="stack" style={{ gap: 8, minWidth: 140 }}>
        {slices.map((slice, index) => (
          <div key={slice.label} className="row-between small">
            <span className="row" style={{ gap: 8 }}>
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 3,
                  background: DONUT_COLORS[index % DONUT_COLORS.length],
                  display: 'inline-block',
                }}
              />
              <span className="truncate">{slice.label}</span>
            </span>
            <span className="mono muted">{slice.formatted}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

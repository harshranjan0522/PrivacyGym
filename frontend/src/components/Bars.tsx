import { fmt } from "@/lib/api";

export default function Bars({ rows, max, digits = 1, tone = "green" }: {
  rows: { label: string; value: number }[];
  max?: number;
  digits?: number;
  tone?: "green" | "blue" | "purple" | "red";
}) {
  const scale = max ?? Math.max(1, ...rows.map(({ value }) => value));
  return (
    <div className={`bars tone-${tone}`}>
      {rows.map(({ label, value }, index) => (
        <div className="bar" key={`${label}-${index}`}>
          <span>{label}</span>
          <b>{fmt(value, digits)}</b>
          <span className="track" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, value / scale * 100))}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

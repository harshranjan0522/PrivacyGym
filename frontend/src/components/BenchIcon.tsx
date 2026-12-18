export type IconName = "data" | "agent" | "grade" | "shield" | "arrow" | "flow" | "upload" | "spark" | "task" | "check" | "home" | "clock";

const paths: Record<IconName, React.ReactNode> = {
  data: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0" /></>,
  agent: <><rect x="4.5" y="7" width="15" height="12" rx="4" /><path d="M12 7V3m-2 0h4M2 12h2.5M19.5 12H22M10 15.5h4" /><path d="M8.5 11.8h.1m6.8 0h.1" strokeWidth="2.6" /></>,
  grade: <><path d="M5 3h10l4 4v14H5zM14 3v5h5" /><path d="m8 14 2 2 5-5" /></>,
  shield: <><path d="M12 2 4 5v6c0 4.9 3.1 8.7 8 11 4.9-2.3 8-6.1 8-11V5z" /><path d="m9 12 2 2 4-4" /></>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  flow: <><rect x="8" y="2" width="8" height="6" rx="1" /><path d="M12 8v5M5 17v-4h14v4" /><rect x="2" y="17" width="6" height="5" rx="1" /><rect x="16" y="17" width="6" height="5" rx="1" /></>,
  upload: <><path d="M12 16V3m-5 5 5-5 5 5M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" /></>,
  spark: <><path d="M12 2c0 6.5-3.5 10-10 10 6.5 0 10 3.5 10 10 0-6.5 3.5-10 10-10C15.5 12 12 8.5 12 2zM19 2v4m-2-2h4" /></>,
  task: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 8h8m-8 4h8m-8 4h5" /></>,
  check: <path d="m4 12 5 5L20 6" />,
  home: <><path d="m3 10 9-7 9 7M5 9v12h14V9m-9 12v-6h4v6" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6l3 2" /></>,
};

export default function BenchIcon({ name, size = 21 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

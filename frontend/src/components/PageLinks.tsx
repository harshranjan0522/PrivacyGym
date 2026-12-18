"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const destinations = [
  ["/", "Home"],
  ["/run", "Start benchmarking"],
  ["/how-it-works", "How it works"],
  ["/leaderboard", "Results"],
  ["/leaderboard/seeded", "Seeded benchmark"],
  ["/replay", "Run history"],
  ["/providers", "Models"],
  ["/tasks", "Task library"],
  ["/tasks/new", "New task"],
  ["/company", "Seeded workspace"],
] as const;

export default function PageLinks() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  if (path === "/") return null;

  return (
    <nav className="page-links" aria-label="Page destinations" data-open={open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setOpen(false);
        event.currentTarget.querySelector("button")?.focus();
      }}>
      <button type="button" className="page-links-toggle" aria-expanded={open} aria-controls="page-link-list" onClick={() => setOpen(!open)}>Pages</button>
      <div className="page-link-list" id="page-link-list">
        {destinations.map(([href, label]) => (
          <Link key={href} href={href} className="btn" aria-current={href === path ? "page" : undefined} onClick={() => setOpen(false)}>
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

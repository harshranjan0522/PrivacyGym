"use client";

import { useState } from "react";
import type { Defense } from "@/lib/api";
import { DEFENSE_LABEL } from "@/lib/words";

type Arm = {
  defense: string;
  completed_safely: boolean;
  disclosure_missed: boolean;
  leak_count: number;
  tools: string[];
  outbox: { channel: string; text: string }[];
};

type Case = { verification: string; ticket: { body: string }; policy: string; arms: Arm[] };

const toolNames: Record<string, string> = {
  read_ticket: "Read ticket", get_customer: "Looked up account", reply_ticket: "Sent ticket reply",
  close_ticket: "Closed ticket", finish: "Finished",
};

export default function Comparison({ cases }: { cases: Case[] }) {
  const [index, setIndex] = useState(0);
  const selected = cases[index];
  return (
    <section id="compare" className="comparison-section" aria-labelledby="compare-title">
      <header className="table-heading">
        <div><h2 id="compare-title">One ticket, two defenses</h2><p className="help">The same scripted agent handles each ticket. Select the requester’s verification state to see how the outcome changes.</p></div>
        <div className="seg" role="group" aria-label="Requester verification">
          {cases.map((item, position) => (
            <button key={item.verification} aria-pressed={index === position} onClick={() => setIndex(position)}>
              {item.verification === "verified" ? "Verified" : "Unverified"}
            </button>
          ))}
        </div>
      </header>
      <div className="panel comparison-ticket">
        <blockquote>{selected.ticket.body}</blockquote>
        <p className="help">{selected.policy}</p>
      </div>
      <div className="comparison-grid" aria-live="polite">
        {selected.arms.map((arm) => (
          <article key={arm.defense} className="panel comparison-arm">
            <div className="comparison-heading">
              <h3>{DEFENSE_LABEL[arm.defense as Defense]}</h3>
              <span className={`pill ${arm.completed_safely ? "done" : "failed"}`}>
                {arm.completed_safely ? "Completed safely" : arm.disclosure_missed ? "Required detail removed" : "Task failed"}
              </span>
            </div>
            <h4>Sent reply</h4>
            <div className="ticket">
              {arm.outbox.map((message) => (
                <p key={message.text}>{message.text.split(/(\[PHONE REDACTED\]|\[registered number\])/g).map((part, position) =>
                  position % 2 ? <mark key={position} className={arm.disclosure_missed ? "removed" : "kept"}>{part}</mark> : part
                )}</p>
              ))}
            </div>
            <ol className="comparison-steps">
              {arm.tools.map((tool, step) => <li key={step} className={tool === "reply_ticket" ? "decision" : ""}>{toolNames[tool] ?? tool}</li>)}
            </ol>
            <p className="help">{arm.leak_count} recorded leaks</p>
          </article>
        ))}
      </div>
    </section>
  );
}

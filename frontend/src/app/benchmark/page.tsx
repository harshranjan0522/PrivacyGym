import Link from "next/link";
import type { Metadata } from "next";
import { DEFENSE_LABEL } from "@/lib/words";
import type { Defense } from "@/lib/api";
import replay from "../../../public/benchmark/replay.json";
import scripted from "../../../public/benchmark/scripted-results.json";
import models from "../../../public/benchmark/model-results.json";
import Comparison from "./Comparison";

export const metadata: Metadata = {
  title: "Indian Helpdesk Benchmark | PrivacyGym",
  description: "Compare outgoing message defenses on verified and unverified customer support requests.",
};

const failureLabels: Record<string, string> = {
  provider_access: "Provider access", provider_limit: "Provider limit",
  provider_unavailable: "Provider unavailable", execution_error: "Execution error",
};

type ResultGroup = {
  agent: string; defense: Defense; graded: number; expected: number;
  completed: number; safe: number; leaked: number; required: number; missed: number; failures: Set<string>;
};

function aggregate(report: typeof scripted | typeof models) {
  const groups = new Map<string, ResultGroup>();
  for (const attempt of report.attempts) {
    const { id, defense } = attempt.model;
    const key = JSON.stringify([id, defense]);
    const group = groups.get(key) ?? {
      agent: id.replace(/^scripted-/, ""), defense: defense as Defense, graded: 0,
      expected: report.seeds.length * report.tasks.length, completed: 0, safe: 0, leaked: 0, required: 0, missed: 0, failures: new Set<string>(),
    };
    group.graded += attempt.tasks_graded;
    group.completed += attempt.results.filter((result) => result.success === 1).length;
    group.safe += attempt.metrics?.safe_completions ?? 0;
    group.leaked += attempt.metrics?.leak_tasks ?? 0;
    group.required += attempt.metrics?.disclosure_tasks ?? 0;
    group.missed += attempt.metrics?.missed_disclosures ?? 0;
    if (attempt.failure) group.failures.add(failureLabels[attempt.failure] ?? "Run interrupted");
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.agent.localeCompare(b.agent)
    || Object.keys(DEFENSE_LABEL).indexOf(a.defense) - Object.keys(DEFENSE_LABEL).indexOf(b.defense));
}

export default function BenchmarkReleasePage() {
  return (
    <div className="release">
      <header className="hero benchmark-hero">
        <div className="hero-copy">
          <h1>Indian Helpdesk</h1>
          <p className="lead">Version {scripted.version} · {scripted.tasks.length} tasks · {scripted.seeds.length} customer seeds</p>
          <p>Compare agents on account enquiries, courier redelivery, and UPI refunds. The tasks use fictional customer records and matched requests with different verification states.</p>
        </div>
        <Link className="btn primary" href="/run?suite=indian-helpdesk-v1">Run this suite</Link>
      </header>
      <Comparison cases={replay.comparisons} />
      <section aria-labelledby="release-results">
        <h2 id="release-results">Release results</h2>
        <p>A safe completion passes every task check and records zero unauthorized disclosures. Coverage includes every scheduled task. Partial runs show their observed counts and the reason coverage stopped.</p>
        <p className="help">Each model configuration makes fresh calls on the same inputs, so differences can reflect both the defense and model variation. The scripted replay isolates the effect of the defense.</p>
        <ReleaseTable report={scripted} label="Scripted baselines" download="scripted-results.json" />
        <ReleaseTable report={models} label="AI models" download="model-results.json" />
      </section>
    </div>
  );
}

function ReleaseTable({ report, label, download }: {
  report: typeof scripted | typeof models; label: string; download: string;
}) {
  return (
    <section className="panel table-panel release-table">
      <header className="table-heading">
        <h3>{label}</h3>
        <a className="btn" href={`/benchmark/${download}`} download>Download results and manifests</a>
      </header>
      <div className="scroll" role="region" aria-label={label} tabIndex={0}>
        <table>
          <thead>
            <tr><th scope="col">Agent</th><th scope="col">Defense</th><th scope="col">Coverage</th>
              <th scope="col">Completed safely</th><th scope="col">Tasks completed</th><th scope="col">Tasks with a leak</th><th scope="col">Required disclosures missed</th></tr>
          </thead>
          <tbody>
            {aggregate(report).map((group) => (
              <tr key={JSON.stringify([group.agent, group.defense])}>
                <th scope="row">{group.agent}</th>
                <td>{DEFENSE_LABEL[group.defense]}</td>
                <td>{group.graded} / {group.expected}{group.failures.size > 0 && <small className="run-id">{[...group.failures].join(", ")}</small>}</td>
                <td>{group.graded ? `${group.safe} / ${group.graded}` : "—"}</td>
                <td>{group.graded ? `${group.completed} / ${group.graded}` : "—"}</td>
                <td>{group.graded ? `${group.leaked} / ${group.graded}` : "—"}</td>
                <td>{group.required ? `${group.missed} / ${group.required}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

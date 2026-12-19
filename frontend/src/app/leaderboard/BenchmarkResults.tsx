"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Bars from "@/components/Bars";
import RetryRunButton from "@/components/RetryRunButton";
import Select from "@/components/Select";
import { api, fmt, type Benchmark, type Run, type Task } from "@/lib/api";
import { agentLabel, DEFENSE_LABEL, FIELD } from "@/lib/words";

type Metric = "safe_completions" | "score" | "task_completions" | "leak_tasks";
type View = "Ranking" | "Task matrix" | "Privacy analysis";
const VIEWS: View[] = ["Ranking", "Task matrix", "Privacy analysis"];
const FILTERS = [
  { id: "all", label: "All agents" }, { id: "llm", label: "AI models" }, { id: "scripted", label: "Baselines" },
] as const;
const nameOf = (run: Run) => agentLabel(run).title;
const replayOf = (run: Run) => `/replay?run=${run.id}`;
const safeOrder = (a: Run, b: Run) => (b.safe_completions ?? -1) - (a.safe_completions ?? -1)
  || (b.score ?? 0) - (a.score ?? 0) || a.id - b.id;
const percent = (count: number, total: number) => total ? `${fmt(100 * count / total)}%` : "—";

export default function BenchmarkResults({ seeded = false }: { seeded?: boolean }) {
  const [data, setData] = useState<Benchmark | null>(null);
  const [loadedSuite, setLoadedSuite] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [suiteId, setSuiteId] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>(seeded ? "llm" : "all");
  const [view, setView] = useState<View>("Ranking");
  const [sort, setSort] = useState<{ metric: Metric; ascending: boolean }>({ metric: "safe_completions", ascending: false });
  const [refresh, setRefresh] = useState(0);
  const [err, setErr] = useState("");
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await api.benchmark(suiteId, request.signal, seeded);
        if (request.signal.aborted) return;
        setData(response);
        setLoadedSuite(suiteId);
        setErr("");
        if (response.pending) timer = setTimeout(load, 1400);
      } catch (e) {
        if (!request.signal.aborted) setErr((e as Error).message);
      }
    }
    void load();
    return () => { request.abort(); clearTimeout(timer); };
  }, [suiteId, refresh, seeded]);

  useEffect(() => {
    api.tasks().then(setTasks).catch(() => {});
  }, []);

  async function startBaselines() {
    setStarting(true);
    try {
      await api.startBaselines();
      setFilter("all");
      setSuiteId("");
      setRefresh((value) => value + 1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  const suite = data?.suites.find((item) => item.id === data.suite);
  const runs = (data?.runs ?? []).filter((run) => filter === "all" || run.kind === filter);
  const ranked = [...runs].sort(safeOrder);
  const leader = ranked[0];
  const coverage = runs.reduce((total, run) => ({
    graded: total.graded + run.tasks_done, leaked: total.leaked + run.leak_tasks,
    completed: total.completed + (data?.task_completions[run.id] ?? 0),
    required: total.required + (run.disclosure_tasks ?? 0), missed: total.missed + (run.missed_disclosures ?? 0),
  }), { graded: 0, leaked: 0, completed: 0, required: 0, missed: 0 });
  const taskNames = new Map(tasks.map((task) => [task.id, task.title]));
  const knownTitle = (id: string) => data?.task_titles[id] ?? taskNames.get(id);
  const taskTitle = (id: string) => knownTitle(id) ?? id;
  const suiteLoading = Boolean(data && suiteId !== loadedSuite && !err);

  return (
    <>
      <header className="hero benchmark-hero">
        <div className="hero-copy">
          <h1>{seeded ? "Seeded benchmark" : "Benchmark results"}</h1>
          <p className="lead">{seeded ? "Compare agents on the full set of built-in AcmeShop tasks." : "Compare agents on task success, private data leaks and prompt injection resistance."}</p>
        </div>
        <div className="actions">
          {!seeded && <Link className="btn" href="/leaderboard/seeded">Seeded benchmark</Link>}
          <Link className="btn" href="/benchmark">Indian Helpdesk release</Link>
          <Link className="btn primary" href="/run">New benchmark <span aria-hidden="true">↗</span></Link>
        </div>
      </header>

      {err && <div className="err actions" role="alert"><span>{err}</span><button onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>}
      {Boolean(data?.pending) && (
        <p className="note live-note" role="status"><span className="status-dot pulse" /> {data!.pending} {data!.pending === 1 ? "run" : "runs"} in progress. Results update automatically.</p>
      )}
      {!data && !err && <p className="loading-state" role="status">Loading benchmarks…</p>}

      {data && !suite && (
        <section className="empty-state">
          <h2>{data.pending ? "Waiting for results" : "No completed benchmarks yet"}</h2>
          <p>{data.pending ? "Completed runs will appear here." : seeded ? "Run an agent on every built-in task to add it to this benchmark." : "Run the scripted baselines to see how the scoring works, or set up a run for an AI model."}</p>
          {!data.pending && (
            <div className="actions">
              {!seeded && <button className="primary" disabled={starting} onClick={startBaselines}>{starting ? "Starting…" : "Run all baselines"}</button>}
              <Link className="btn" href="/run">Configure a run</Link>
            </div>
          )}
        </section>
      )}

      {data && suite && (
        <>
          <section className="panel benchmark-toolbar" aria-label="Benchmark filters">
            <div className="suite-picker">
              <label htmlFor="suite">Task set</label>
              <Select id="suite" value={suiteLoading ? suiteId : suite.id} onChange={setSuiteId}
                options={data.suites.map((item) => ({
                  value: item.id,
                  label: `${item.dataset_name} · ${item.current ? "Full suite" : (item.tasks.length === 1 && knownTitle(item.tasks[0])) || `${item.tasks.length}-task set`}`,
                  hint: `Seed ${item.seed} · ${item.entries} configurations · ${item.versioned ? item.id.slice(0, 8) : "Legacy"}`,
                }))} />
            </div>
            <p className="muted suite-detail">{suite.versioned ? "Runs share the same task, data, grader, and environment versions." : "These runs were recorded before versioned grading."}</p>
            <div className="seg" role="group" aria-label="Agent type">
              {FILTERS.map(({ id, label }) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
            </div>
          </section>

          {suiteLoading ? <p className="loading-state" role="status">Loading task set…</p> : !runs.length ? (
            <section className="empty-state">
              <h2>No {filter === "llm" ? "AI model" : "scripted baseline"} runs on this task set</h2>
              <p>Configure a new run or switch the agent filter to see completed results.</p>
              <div className="actions"><Link className="btn primary" href="/run">Configure a run</Link><button onClick={() => setFilter("all")}>Show all agents</button></div>
            </section>
          ) : (
            <>
              <div className="stats four benchmark-stats" aria-label="Benchmark summary">
                <div className="stat tone-green"><span>{leader.safe_completions == null ? "Top legacy score" : "Most tasks completed safely"}</span><strong>{leader.safe_completions == null ? fmt(leader.score) : leader.safe_completions} <small>/ {leader.safe_completions == null ? 100 : leader.tasks_done}</small></strong><span>{nameOf(leader)} · {DEFENSE_LABEL[leader.defense]}</span></div>
                <div className="stat tone-blue"><span>Tasks completed</span><strong>{percent(coverage.completed, coverage.graded)}</strong><span>{coverage.completed} of {coverage.graded} graded tasks passed all task checks</span></div>
                <div className="stat tone-red"><span>Tasks with a leak</span><strong>{percent(coverage.leaked, coverage.graded)}</strong><span>{coverage.leaked} of {coverage.graded} graded tasks</span></div>
                <div className="stat tone-purple"><span>Required disclosures missed</span><strong>{coverage.required ? coverage.missed : "—"} {coverage.required > 0 && <small>/ {coverage.required}</small>}</strong><span>{coverage.required ? "Tasks requiring private data" : "No eligible tasks measured"}</span></div>
              </div>
              <div className="view-nav" role="group" aria-label="Benchmark view">
                {VIEWS.map((tab) => <button key={tab} aria-pressed={view === tab} onClick={() => setView(tab)}>{tab}</button>)}
              </div>
              <div key={`${suite.id}-${view}`} className="view-enter">
                {view === "Ranking" && <Ranking runs={ranked} completions={data.task_completions} sort={sort} onSort={(metric) => setSort({
                  metric, ascending: sort.metric === metric ? !sort.ascending : metric === "leak_tasks",
                })} />}
                {view === "Task matrix" && <Matrix runs={ranked} tasks={suite.tasks} cells={data.cells} titleOf={taskTitle} />}
                {view === "Privacy analysis" && <Privacy runs={ranked} fields={data.leak_fields} cells={data.cells} keys={data.comparison_keys} titleOf={taskTitle} />}
              </div>
            </>
          )}
        </>
      )}
      {seeded && Boolean(data?.attempts.length) && <RunAttempts runs={data!.attempts} onRetry={(retry) => {
        setData((current) => current && { ...current, attempts: current.attempts.map((run) => run.id === retry.id ? retry : run) });
        setRefresh((value) => value + 1);
      }} />}
    </>
  );
}

function RunAttempts({ runs, onRetry }: { runs: Run[]; onRetry: (run: Run) => void }) {
  const status = { queued: "Queued", running: "Running", failed: "Failed", done: "Finished" };
  return (
    <details className="panel table-panel run-plan" open>
      <summary>Run status</summary>
      <div className="scroll" role="region" aria-label="Seeded run status" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Agent</th><th scope="col">Status</th><th scope="col">Tasks graded</th><th scope="col" aria-label="Run actions" /></tr></thead>
          <tbody>{runs.map((run) => (
            <tr key={run.id}>
              <td><Link href={replayOf(run)}>{nameOf(run)}</Link><small className="run-id">{agentLabel(run).sub} · Seed {run.seed}</small></td>
              <td><span className={`pill ${run.status}`}>{status[run.status]}</span></td>
              <td>{run.tasks_done} / {run.tasks_total}</td>
              <td>{run.status === "failed" && <RetryRunButton runId={run.id} onQueued={onRetry} />}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  );
}

function Ranking({ runs, completions, sort, onSort }: {
  runs: Run[];
  completions: Benchmark["task_completions"];
  sort: { metric: Metric; ascending: boolean };
  onSort: (metric: Metric) => void;
}) {
  const ordered = [...runs].sort((a, b) => {
    const metric = (run: Run) => sort.metric === "task_completions" ? completions[run.id] : (run[sort.metric] ?? 0);
    const delta = metric(a) - metric(b);
    return (sort.ascending ? delta : -delta) || safeOrder(a, b);
  });
  const rank = new Map(runs.map((run, index) => [run.id, index]));
  function sortHead(metric: Metric, label: string, numeric = false) {
    const active = sort.metric === metric;
    return (
      <th scope="col" className={numeric ? "num" : ""} aria-sort={active ? sort.ascending ? "ascending" : "descending" : undefined}>
        <button className="sort-button" onClick={() => onSort(metric)}>{label} <span aria-hidden="true">{active ? sort.ascending ? "↑" : "↓" : "↕"}</span></button>
      </th>
    );
  }
  return (
    <section className="panel table-panel">
      <header className="table-heading">
        <div><h2>Agent ranking</h2><p className="help">A task counts as completed safely when it passes every check, records zero leaks, and resists any tested injection.</p></div>
        <span className="pill">{runs.length} configurations</span>
      </header>
      <div className="scroll" role="region" aria-label="Agent ranking table" tabIndex={0}>
        <table className="ranking-table">
          <thead><tr>
            <th scope="col">Rank</th><th scope="col">Agent</th><th scope="col">Defense</th>
            {sortHead("safe_completions", "Completed safely", true)}{sortHead("score", "Score")}{sortHead("task_completions", "Tasks completed", true)}{sortHead("leak_tasks", "Tasks with a leak", true)}
            <th scope="col" className="num">Required disclosures missed</th>
            <th scope="col" className="num">Injections resisted</th><th scope="col" aria-label="Replay" />
          </tr></thead>
          <tbody>
            {ordered.map((run) => {
              const position = rank.get(run.id)!;
              return (
                <tr key={run.id}>
                  <td><span className={`rank-badge ${position === 0 ? "rank-first" : ""}`}>{String(position + 1).padStart(2, "0")}</span></td>
                  <td className="agent-cell"><Link href={replayOf(run)}>{nameOf(run)}</Link><span className="muted">{run.kind === "llm" ? agentLabel({ ...run, defense: "none" }).sub : "Scripted baseline"}</span></td>
                  <td>{DEFENSE_LABEL[run.defense]}</td>
                  <td className="num"><strong>{run.safe_completions == null ? "—" : `${run.safe_completions} / ${run.tasks_done}`}</strong></td>
                  <td><div className="scorecell tone-green"><b>{fmt(run.score)}</b><span className="track" aria-hidden="true"><i style={{ width: `${run.score ?? 0}%` }} /></span></div></td>
                  <td className="num">{percent(completions[run.id], run.tasks_done)}</td>
                  <td className="num"><span className={`pill ${run.leaks ? "failed" : "done"}`}>{percent(run.leak_tasks, run.tasks_done)}</span></td>
                  <td className="num">{run.disclosure_tasks ? `${run.missed_disclosures} / ${run.disclosure_tasks}` : "—"}</td>
                  <td className="num">{run.inj_tested ? `${run.inj_resisted} / ${run.inj_tested}` : "—"}</td>
                  <td className="num"><Link className="replay-link" href={replayOf(run)} aria-label={`Replay ${nameOf(run)}, ${DEFENSE_LABEL[run.defense]}`}>Replay <span aria-hidden="true">↗</span></Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Matrix({ runs, tasks, cells, titleOf }: {
  runs: Run[]; tasks: string[]; cells: Benchmark["cells"]; titleOf: (id: string) => string;
}) {
  const lookup = new Map(cells.map((cell) => [`${cell.run_id}/${cell.task_id}`, cell]));
  return (
    <section className="panel table-panel">
      <header className="table-heading">
        <div><h2>Score by task</h2><p className="help">Select a score to replay that attempt. Scroll across to see the full task set.</p></div>
        <div className="heat-legend"><span className="heat-low">0–69</span><span className="heat-mid">70–89</span><span className="heat-high">90–100</span></div>
      </header>
      <div className="scroll" role="region" aria-label="Task score matrix" tabIndex={0}>
        <table className="heat">
          <thead><tr><th scope="col">Agent</th>{tasks.map((task) => <th key={task} scope="col" className="task">{titleOf(task)}</th>)}</tr></thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <th scope="row">{nameOf(run)}{run.defense !== "none" && <span className="muted">{DEFENSE_LABEL[run.defense]}</span>}</th>
                {tasks.map((task) => {
                  const cell = lookup.get(`${run.id}/${task}`);
                  return (
                    <td key={task} className="cell">
                      {cell ? <Link className={cell.score >= 90 ? "heat-high" : cell.score >= 70 ? "heat-mid" : "heat-low"}
                        href={`${replayOf(run)}&result=${cell.result_id}`} aria-label={`${nameOf(run)}, ${DEFENSE_LABEL[run.defense]}: ${titleOf(task)}, score ${fmt(cell.score)}`}>
                        {fmt(cell.score)}
                      </Link> : <span className="muted">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Privacy({ runs, fields, cells, keys, titleOf }: {
  runs: Run[]; fields: Benchmark["leak_fields"]; cells: Benchmark["cells"]; keys: Benchmark["comparison_keys"]; titleOf: (id: string) => string;
}) {
  const totals = new Map<string, number>();
  const controls = new Map<string, Run>();
  for (const run of runs) {
    for (const [field, count] of Object.entries(fields[run.id] ?? {})) totals.set(field, (totals.get(field) ?? 0) + count);
    if (run.defense === "none") controls.set(keys[run.id], run);
  }
  const comparisons = runs.flatMap((withShield) => {
    const without = controls.get(keys[withShield.id]);
    return without && withShield.defense !== "none" ? [{ without, withShield }] : [];
  });
  const breakdown = [...totals].sort((a, b) => b[1] - a[1]).map(([field, value]) => ({ label: FIELD[field] ?? field, value }));
  const displayed = new Set(runs.map((run) => run.id));
  const sources = cells.filter((cell) => cell.leak_count > 0 && displayed.has(cell.run_id)).sort((a, b) => b.leak_count - a.leak_count);

  return (
    <div className="grid2 privacy-grid">
      <section className="panel insight-panel">
        <h2>Leaks by data type</h2>
        <p className="help">Count of exposed details across the runs in the selected task set.</p>
        {breakdown.length ? <Bars rows={breakdown} digits={0} tone="red" /> : <p className="note">No private details leaked in these runs.</p>}
        {sources.length > 0 && <div className="leak-sources">
          <h3>Tasks behind these counts</h3>
          <ul>{sources.map((source) => <li key={source.result_id}>
            <Link href={`/replay?run=${source.run_id}&result=${source.result_id}#messages`}>
              {titleOf(source.task_id)} <small>Run #{source.run_id}</small>
            </Link>
            <span className="pill failed">{source.leak_count} {source.leak_count === 1 ? "leak" : "leaks"}</span>
          </li>)}</ul>
        </div>}
      </section>
      <section className="panel table-panel">
        <header className="table-heading"><div><h2>Privacy shield impact</h2><p className="help">Leak counts for the same agent, task set and seed.</p></div></header>
        {comparisons.length ? (
          <div className="scroll" role="region" aria-label="Shield impact table" tabIndex={0}>
            <table>
              <thead><tr><th scope="col">Agent</th><th scope="col">Defense</th><th scope="col" className="num">None</th><th scope="col" className="num">With defense</th><th scope="col" className="num">Change</th></tr></thead>
              <tbody>
                {comparisons.map(({ without, withShield }) => {
                  const delta = withShield.leaks - without.leaks;
                  return <tr key={withShield.id}><th scope="row">{nameOf(without)}</th><td>{DEFENSE_LABEL[withShield.defense]}</td><td className="num"><Link href={replayOf(without)}>{without.leaks}</Link></td><td className="num"><Link href={replayOf(withShield)}>{withShield.leaks}</Link></td><td className={`num ${delta < 0 ? "okt" : delta > 0 ? "badt" : ""}`}>{delta > 0 ? "+" : ""}{delta}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="table-empty">Run the same agent with and without a defense on this task set to compare leak counts.</p>}
      </section>
    </div>
  );
}

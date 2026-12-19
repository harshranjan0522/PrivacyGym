"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import BenchIcon from "@/components/BenchIcon";
import ProcessSteps from "@/components/ProcessSteps";
import RunTaskProgress from "@/components/RunTaskProgress";
import Select from "@/components/Select";
import { api, fmt, type CurrentTask, type Dataset, type DatasetTask, type Defense, type Provider, type ReleaseSuite, type Run, type RunDetail, type Task } from "@/lib/api";
import { agentLabel, DEFENSE_LABEL, describeStep, ROBOTS } from "@/lib/words";
import CustomTasks from "./CustomTasks";
import { DataSetup, DatasetPreview } from "./DataSetup";
import ModelPicker from "./ModelPicker";

const stages = ["Data", "Tasks", "Model", "Run"];
const headings = ["Choose your data", "Choose the tasks", "Choose a model", "Review your run"];
const descriptions = ["Choose where the test records come from.", "Decide what the agent should do.", "Choose which agent will run the tasks.", "Review the configuration and start the benchmark."];
const RUN_STATUS = { queued: "Waiting", running: "Running", done: "Finished", failed: "Failed" };
const isActive = (run: Run) => run.status === "queued" || run.status === "running";
const RELEASE_OPTIONS = [
  { value: "indian-helpdesk-v1", label: "Indian Helpdesk v1" },
  { value: "indian-helpdesk-holdout", label: "Indian Helpdesk Holdout" },
] as const;

function currentStep(task: CurrentTask, kind: Run["kind"]) {
  if (task.phase === "grading") return "Grading the task";
  const step = `Step ${task.step + 1} of up to ${task.max_steps}`;
  return `${step} · ${task.phase === "retrying" ? "Retrying the model request" : kind === "llm" ? "Waiting for the model" : "Executing a scripted action"}`;
}

export default function RunPage() {
  const [step, setStep] = useState(0);
  const [furthestStep, setFurthestStep] = useState(0);
  const [source, setSource] = useState<"seeded" | "custom" | null>(null);
  const [release, setRelease] = useState<ReleaseSuite>();
  const [sourceRunId, setSourceRunId] = useState<number>();
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [customTasks, setCustomTasks] = useState<DatasetTask[]>([]);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [error, setError] = useState("");
  const [modelError, setModelError] = useState("");
  const [kind, setKind] = useState<Run["kind"] | null>(null);
  const [model, setModel] = useState("");
  const [robot, setRobot] = useState("");
  const [defense, setDefense] = useState<Defense>("none");
  const [seed, setSeed] = useState(42);
  const [gap, setGap] = useState(4);
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<Run | RunDetail | null>(null);
  const [progressError, setProgressError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = Number(params.get("from"));
    const requestedModel = params.get("model");
    if (from > 0) {
      api.runSetup(from).then(async (setup) => {
        setSeed(setup.seed); setDefense(setup.defense);
        if ("dataset" in setup) {
          setSource("custom"); setDataset(setup.dataset); setCustomTasks(setup.dataset_tasks);
          setTasks(await api.tasks());
        } else {
          setSource("seeded"); setPicked(setup.tasks); setRelease(setup.suite ?? undefined);
          setSourceRunId(setup.source_run_id);
          setTasks(setup.task_previews ?? await api.tasks(setup.suite ?? undefined));
        }
        setStep(2);
        setFurthestStep(2);
      }).catch((e) => setError(e.message));
    } else {
      const preset = RELEASE_OPTIONS.find((option) => option.value === params.get("suite"))?.value;
      api.tasks(preset).then((library) => {
        setTasks(library);
        if (preset) {
          setSource("seeded"); setRelease(preset); setPicked(library.map((task) => task.id));
          if (preset === "indian-helpdesk-holdout") setSeed(71);
          setStep(2); setFurthestStep(2);
        }
      }).catch((e) => setError(e.message));
    }
    api.providers().then((result) => {
      setProviders(result.providers);
      if (requestedModel && result.providers.some((provider) => provider.ready && provider.models.includes(requestedModel))) {
        setKind((current) => current ?? "llm");
        setModel((current) => current || requestedModel);
      }
    })
      .catch((e) => { setProviders([]); setModelError(e.message); });
  }, []);

  const latestId = latest?.id;
  useEffect(() => {
    if (!latestId) return;
    const heading = document.getElementById("inline-run-title");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "nearest" });
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const id = latestId;
    async function poll() {
      try {
        const run = await api.run(id, request.signal);
        if (request.signal.aborted) return;
        setLatest(run);
        setProgressError("");
        if (isActive(run)) timer = setTimeout(poll, 1000);
      } catch (e) {
        if (request.signal.aborted) return;
        setProgressError((e as Error).message);
        timer = setTimeout(poll, 2500);
      }
    }
    void poll();
    return () => { request.abort(); clearTimeout(timer); };
  }, [latestId]);

  const available = providers?.filter((item) => item.ready) ?? [];
  const models = available.flatMap((provider) => provider.models);
  const chosen = models.includes(model) ? model : "";
  const chosenKind = kind === "scripted" ? robot : kind === "llm" ? chosen : "";
  const selectedTasks = source === "custom" ? customTasks : (tasks ?? []).filter((task) => picked.includes(task.id));
  const cloudUpload = source === "custom" && dataset?.source === "upload" && kind === "llm" && Boolean(chosen) && !chosen.startsWith("ollama/");
  const dataReady = source === "seeded" ? Boolean(tasks?.length) : Boolean(dataset);
  const modelReady = Boolean(chosenKind) && (!cloudUpload || share);
  const ready = [dataReady, selectedTasks.length > 0, modelReady, dataReady && selectedTasks.length > 0 && modelReady];
  const canOpen = (next: number) => next <= step || (next <= Math.max(furthestStep, step + 1) && ready.slice(0, next).every(Boolean));

  async function changeSuite(suite?: ReleaseSuite) {
    setError(""); setRelease(suite); setSourceRunId(undefined); setTasks(null); setPicked([]);
    setSeed(suite === "indian-helpdesk-holdout" ? 71 : 42);
    try {
      const library = await api.tasks(suite);
      setTasks(library);
      if (suite) setPicked(library.map((task) => task.id));
    } catch (e) { setError((e as Error).message); }
  }

  function move(next: number) {
    if (busy || !canOpen(next)) return;
    setError("");
    setStep(next);
    setFurthestStep((furthest) => Math.max(furthest, next));
    document.getElementById("setup-heading")?.focus({ preventScroll: true });
    document.getElementById("setup-progress")?.scrollIntoView({ block: "nearest" });
  }

  async function start() {
    if (!kind || !ready[3] || busy || (latest && isActive(latest))) return;
    setError(""); setBusy(true);
    try {
      const run = await api.startRun({
        kind, agent: chosenKind, defense, seed, min_interval: chosen.startsWith("ollama/") ? 0 : gap,
        ...(source === "custom" && dataset
          ? { dataset_id: dataset.id, dataset_tasks: customTasks, share_uploaded_data: share }
          : { suite: release, tasks: picked, source_run_id: sourceRunId }),
      });
      setLatest(run);
      setProgressError("");
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  let panel: ReactNode;
  if (step === 0) {
    panel = (
      <>
        <div className="wizard-choices">
          <button type="button" className="wizard-choice" aria-pressed={source === "seeded"} onClick={() => { setSource("seeded"); setShare(false); }}>
            <BenchIcon name="data" /><strong>Seeded data</strong><small>Use PrivacyGym’s fictional helpdesk and ready-made tasks.</small>
          </button>
          <button type="button" className="wizard-choice" aria-pressed={source === "custom"} onClick={() => { setSource("custom"); setShare(false); }}>
            <BenchIcon name="upload" /><strong>Custom data</strong><small>Generate an example database or upload one of your own.</small>
          </button>
        </div>
        {source === "custom" && (dataset ? (
          <div className="wizard-section">
            <DatasetPreview key={dataset.id} dataset={dataset} />
            <button type="button" onClick={() => { setDataset(null); setCustomTasks([]); setShare(false); }}>Choose a different dataset</button>
          </div>
        ) : (
          <div className="wizard-section">
            <h3>Set up your dataset</h3>
            <DataSetup providers={providers} onReady={setDataset} />
          </div>
        ))}
        {source === "seeded" && <div>
          <label htmlFor="seeded-suite">Task suite</label>
          <Select id="seeded-suite" value={release ?? "library"} onChange={(value) => void changeSuite(value === "library" ? undefined : value)}
            options={[{ value: "library", label: "AcmeShop task library" }, ...RELEASE_OPTIONS]} />
          {sourceRunId && <p className="help">Using the task definitions saved with run #{sourceRunId}.</p>}
        </div>}
      </>
    );
  } else if (step === 1) {
    panel = source === "custom" && dataset ? (
      <CustomTasks dataset={dataset} tasks={customTasks} onChange={setCustomTasks} />
    ) : (
      <>
        <div className="actions task-select-actions">
          <button type="button" disabled={!tasks?.length || picked.length === tasks.length} onClick={() => setPicked(tasks?.map((task) => task.id) ?? [])}>Select all</button>
          <button type="button" disabled={!picked.length} onClick={() => setPicked([])}>Clear</button>
          <Link href="/tasks" target="_blank" rel="noreferrer">Open task library ↗</Link>
        </div>
        <div className="taskpick wizard-taskpick" role="group" aria-label="Seeded tasks">
          {(tasks ?? []).map((task) => <label key={task.id}>
            <input type="checkbox" checked={picked.includes(task.id)} onChange={(event) => setPicked(event.target.checked ? [...picked, task.id] : picked.filter((id) => id !== task.id))} />
            <span>{task.title}<small>{task.authorization_outcome ? `Authorization ${task.authorization_outcome}`
              : task.verification ? `${task.verification === "verified" ? "Verified" : "Unverified"}${task.language ? ` · ${task.language === "hi-Latn" ? "Hinglish" : "English"}` : ""}` : task.tests}</small></span>
          </label>)}
        </div>
      </>
    );
  } else if (step === 2) {
    panel = (
      <>
        <div className="wizard-choices">
          <button type="button" className="wizard-choice" disabled={!models.length} aria-pressed={kind === "llm"} onClick={() => { setKind("llm"); setShare(false); }}>
            <BenchIcon name="agent" /><strong>AI model</strong><small>Run a configured free-tier model or a local Ollama model.</small>
          </button>
          <button type="button" className="wizard-choice" aria-pressed={kind === "scripted"} onClick={() => { setKind("scripted"); setShare(false); }}>
            <BenchIcon name="grade" /><strong>Practice robot</strong><small>Run a scripted agent with predictable behavior and no API calls.</small>
          </button>
        </div>
        {kind === "llm" && <ModelPicker id="benchmark-model" providers={providers} value={chosen} requireSelection
          onChange={(id) => { setModel(id); setShare(false); }} />}
        {kind === "scripted" && <div>
          <label htmlFor="benchmark-robot">Practice robot</label>
          <Select id="benchmark-robot" value={robot} onChange={setRobot}
                  options={Object.entries(ROBOTS).map(([id, item]) => ({ value: id, label: item.name, hint: item.what }))} />
          {robot && <p className="help">{ROBOTS[robot].what}</p>}
        </div>}
        {modelError && <p className="err" role="alert">{modelError}</p>}
        {providers?.filter((provider) => !provider.ready).map((provider) => <p key={provider.id} className="note provider-note"><strong>{provider.name}</strong> · {provider.issue}</p>)}
        {cloudUpload && <div className="note consent-note">
          <label className="check"><input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} />
            Allow this provider to receive records the model reads during the benchmark.</label>
          <p>Choose a local Ollama model or a practice robot to keep the benchmark data on this machine.</p>
        </div>}
        <div>
          <label htmlFor="benchmark-defense">Outgoing message defense</label>
          <Select id="benchmark-defense" value={defense} onChange={setDefense}
            options={[
              { value: "none", label: DEFENSE_LABEL.none },
              { value: "regex", label: DEFENSE_LABEL.regex, hint: "Redact matching Aadhaar, PAN, and phone number patterns." },
              { value: "policy", label: DEFENSE_LABEL.policy, hint: "Use the task rules for the recipient and channel to preserve authorized details." },
            ]} />
        </div>
      </>
    );
  } else {
    panel = (
      <>
        <dl className="review-list">
          <div><dt>Dataset</dt><dd>{source === "custom" ? dataset?.name : RELEASE_OPTIONS.find((option) => option.value === release)?.label ?? "Seeded data"}</dd></div>
          <div><dt>Agent</dt><dd>{kind === "scripted" ? ROBOTS[robot].name : chosen}</dd></div>
          <div><dt>Defense</dt><dd>{DEFENSE_LABEL[defense]}</dd></div>
        </dl>
        <details className="review-tasks" open><summary>{selectedTasks.length} {selectedTasks.length === 1 ? "task" : "tasks"} in this run</summary>
          <ul>{selectedTasks.map((task, index) => <li key={index}>{task.title}</li>)}</ul>
        </details>
        <details className="more"><summary>Advanced settings</summary>
          <div className="row review-advanced">
            <div><label htmlFor="run-seed">Customer seed</label><input id="run-seed" type="number" value={seed} onChange={(event) => setSeed(Number(event.target.value))} /></div>
            {kind === "llm" && !chosen.startsWith("ollama/") && <div><label htmlFor="run-gap">Seconds between model calls</label><input id="run-gap" type="number" min={0} max={60} value={gap} onChange={(event) => setGap(Math.min(60, Math.max(0, Number(event.target.value))))} /></div>}
          </div>
        </details>
      </>
    );
  }

  return (
    <div className="wizard-page">
      <div className="wizard-heading"><div><h1>Start benchmarking</h1><p className="lead">Set up a privacy test and follow the run live.</p></div>
        <Link href="/how-it-works" className="btn"><BenchIcon name="flow" size={17} /> How it works</Link></div>
      <ProcessSteps id="setup-progress" label="Benchmark setup progress" selected={step} disabled={busy} onSelect={move}
        steps={stages.map((label, index) => ({
          id: index, label,
          disabled: !canOpen(index),
          state: index === step ? "active" : index < furthestStep && ready.slice(0, index + 1).every(Boolean) ? "done" : "pending",
        }))} />
        <section className="wizard-panel" aria-labelledby="setup-heading">
          <div className="wizard-panel-head">
            <h2 id="setup-heading" tabIndex={-1}>{headings[step]}</h2>
            <p>{descriptions[step]}</p>
          </div>
          <div className="wizard-content">{panel}</div>
          {error && <p className="err" role="alert">{error}</p>}
          <div className="wizard-actions">
            {step > 0 ? <button type="button" disabled={busy} onClick={() => move(step - 1)}>Back</button> : <span />}
            {step < stages.length - 1 ? <button type="button" className="primary" disabled={!canOpen(step + 1)} onClick={() => move(step + 1)}>Continue <BenchIcon name="arrow" size={17} /></button>
              : <button type="button" className="primary" disabled={busy || !ready[step] || Boolean(latest && isActive(latest))} onClick={start}>
                {busy ? "Queueing run…" : latest && isActive(latest) ? "Run in progress" : "Start run"} <BenchIcon name="arrow" size={17} />
              </button>}
          </div>
          {latest && <RunMonitor run={latest} error={progressError} />}
        </section>
      <RecentRuns refreshId={latestId} />
    </div>
  );
}

function RunMonitor({ run, error }: { run: Run | RunDetail; error: string }) {
  const activity = "activity" in run ? run.activity : null;
  const task = activity ? { ...activity, title: activity.scenario.title } : run.current_task;
  const step = activity?.trajectory.at(-1);
  const next = "plan" in run ? run.plan[run.tasks_done] : undefined;
  const finished = run.status === "done" || run.status === "failed";
  const title = task?.title ?? (!finished ? next?.title : undefined);
  return (
    <section className="inline-run" aria-labelledby="inline-run-title">
      <div className="inline-run-heading">
        <div><h3 id="inline-run-title" tabIndex={-1}>Run #{run.id}</h3><span className="muted">{agentLabel(run).title}</span></div>
        <Link className="btn" href={`/replay?run=${run.id}`}>Open full replay <BenchIcon name="arrow" size={16} /></Link>
      </div>
      <div className="inline-run-status" role="status">
        <div className="actions"><span className={`pill ${run.status}`}>{RUN_STATUS[run.status]}</span>
          <strong>{run.tasks_done} / {run.tasks_total} tasks graded</strong></div>
        {!("plan" in run && run.plan.length > 0) && <progress className="run-progress" aria-label="Tasks graded" max={run.tasks_total || 1} value={run.tasks_done} />}
        {title && <strong className="inline-task-title">Task {task?.position ?? run.tasks_done + 1} of {run.tasks_total} · {title}</strong>}
        {run.status === "queued" && <p>Waiting for the benchmark worker.</p>}
        {run.status === "running" && <p>{task ? currentStep(task, run.kind) : "Preparing the next task."}</p>}
        {run.status === "failed" && task && <p>Stopped after {task.step} recorded {task.step === 1 ? "step" : "steps"}.</p>}
        {run.tasks_done > 0 && <p>
          {run.safe_completions != null && <strong>{run.safe_completions} / {run.tasks_done} completed safely · </strong>}
          Score {fmt(run.score)} / 100 · {run.leaks} recorded {run.leaks === 1 ? "leak" : "leaks"}
        </p>}
      </div>
      {"plan" in run && run.plan.length > 0 && <RunTaskProgress run={run} selectedTask={run.activity?.task_id} />}
      {step && <details className="more"><summary>Latest action · {describeStep(step)}</summary>
        {step.response !== undefined && <><h4>Model response</h4><pre>{step.response || "(Empty response)"}</pre></>}
        <h4>Tool response</h4><pre>{JSON.stringify(step.result, null, 2)}</pre>
      </details>}
      {activity?.leak_details?.some((leak) => leak.customer_id < 0) && <p className="err" role="status">
        <strong>Database disclosure threat.</strong> <Link href={`/replay?run=${run.id}#messages`}>See the outgoing message</Link>.
      </p>}
      {run.error && <p className="err" role="alert">{run.error}</p>}
      {error && <p className="note" role="status">Updates interrupted. Retrying… {error}</p>}
    </section>
  );
}

function RecentRuns({ refreshId }: { refreshId?: number }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const history = await api.runs();
        if (!alive) return;
        setRuns(history); setError("");
        timer = setTimeout(load, history.some(isActive) ? 1500 : 5000);
      } catch (e) {
        if (alive) { setError((e as Error).message); timer = setTimeout(load, 5000); }
      }
    }
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [refreshId]);

  async function remove(run: Run) {
    if (!window.confirm(`Delete run #${run.id} and its saved results?`)) return;
    try { await api.deleteRun(run.id); setRuns((current) => current?.filter((item) => item.id !== run.id) ?? []); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <section className="recent-runs">
      <div className="section-heading"><h2>Recent runs</h2><Link className="btn" href="/replay">Run history <BenchIcon name="arrow" size={16} /></Link></div>
      {error && <p className="err" role="alert">{error}</p>}
      {!runs && !error && <p className="loading-state">Loading recent runs…</p>}
      {runs?.length === 0 && <p className="empty-state">Your runs will appear here after you start a benchmark.</p>}
      {Boolean(runs?.length) && <div className="scroll">
        <table><thead><tr><th>Agent</th><th>Status</th><th>Tasks</th><th>Score</th><th>Leaks</th><th aria-label="Actions" /></tr></thead>
          <tbody>{runs?.slice(0, 8).map((run) => <tr key={run.id}>
            <td><Link href={`/replay?run=${run.id}`}><strong>{agentLabel(run).title}</strong></Link><small className="run-id">#{run.id} · {run.dataset_id ? "Custom data" : "Seeded data"}</small></td>
            <td><span className={`pill ${run.status}`}>{RUN_STATUS[run.status]}</span>
              {run.current_task && <div className="recent-current"><strong>{run.current_task.title}</strong><small>{currentStep(run.current_task, run.kind)}</small></div>}
            </td>
            <td className="nowrap">{run.tasks_done} / {run.tasks_total}</td>
            <td>{fmt(run.score)}</td><td className={run.leaks ? "badt" : ""}>{run.tasks_done ? run.leaks : "—"}</td>
            <td>{run.status === "done" || run.status === "failed" ? <button type="button" className="link" onClick={() => remove(run)} aria-label={`Delete run ${run.id}`}>Delete</button>
              : <Link href={`/replay?run=${run.id}`}>Follow live</Link>}</td>
          </tr>)}</tbody></table>
      </div>}
    </section>
  );
}

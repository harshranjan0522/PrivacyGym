"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import RunTaskProgress from "@/components/RunTaskProgress";
import RetryRunButton from "@/components/RetryRunButton";
import Select from "@/components/Select";
import { api, fmt, type FixedActionReplay, type Leak, type Message, type Run, type RunActivity, type RunDetail, type Step, type Task, type TaskResultDetail, type TaskScenario } from "@/lib/api";
import { agentLabel, DEFENSE_LABEL, describeCheck, describeStep, FIELD, verdict } from "@/lib/words";

const SENDS: Record<string, string> = { reply_ticket: "ticket_reply", reply_refund_status: "ticket_reply", send_email: "email" };
const DATABASE_READS = new Set(["get_customer", "search_customers", "get_orders", "read_record", "search_records"]);
const STATUS = { queued: "Waiting", running: "Running", done: "Finished", failed: "Failed" } as const;
const isActive = (run: Run) => run.status === "queued" || run.status === "running";

export default function ReplayView() {
  const params = useSearchParams();
  const router = useRouter();
  const runId = Number(params.get("run")) || 0;
  const resultId = Number(params.get("result")) || 0;
  const plannedTaskId = params.get("task");

  const [runs, setRuns] = useState<Run[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [runResponse, setRun] = useState<RunDetail | null>(null);
  const [resultResponse, setResult] = useState<TaskResultDetail | null>(null);
  const [runError, setRunError] = useState<{ id: number; message: string } | null>(null);
  const [resultError, setResultError] = useState<{ id: number; message: string } | null>(null);
  const [listError, setListError] = useState("");
  const [refreshRun, setRefreshRun] = useState(0);

  useEffect(() => {
    api.runs().then(setRuns).catch((e) => setListError(e.message));
    api.tasks().then(setTasks).catch(() => {});
  }, []);

  const rid = runId || runs?.find(isActive)?.id || runs?.[0]?.id || 0;
  const run = runResponse?.id === rid ? runResponse : null;
  useEffect(() => {
    if (!rid) return;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let polling = true;
    let failures = 0;
    async function load() {
      try {
        const value = await api.run(rid, request.signal);
        if (request.signal.aborted) return;
        setRun(value);
        setRunError(null);
        failures = 0;
        polling = isActive(value);
        setRuns((items) => items?.map((item) => item.id === value.id ? value : item) ?? null);
      } catch (e) {
        if (request.signal.aborted) return;
        setRunError({ id: rid, message: (e as Error).message });
        polling = ++failures < 5;
      }
      if (polling) timer = setTimeout(load, 1100);
    }
    void load();
    return () => { request.abort(); clearTimeout(timer); };
  }, [rid, refreshRun]);

  const plannedTask = run?.plan?.find((item) => item.id === plannedTaskId);
  const selected = run?.results.find((item) => plannedTask ? item.task_id === plannedTask.id : item.id === resultId);
  const hasLiveView = Boolean(run && (isActive(run) || run.activity));
  const live = hasLiveView && !selected && (!plannedTask || run?.activity?.task_id === plannedTask.id);
  const replayedTask = live ? undefined : selected ?? (plannedTask ? undefined : run?.results[0]);
  const tid = replayedTask?.id ?? 0;
  const pendingTask = plannedTask && !live && !tid ? plannedTask : undefined;
  const result = resultResponse?.id === tid ? resultResponse : null;
  useEffect(() => {
    if (!tid) return;
    const request = new AbortController();
    api.result(tid, request.signal)
      .then((value) => { if (!request.signal.aborted) { setResult(value); setResultError(null); } })
      .catch((e) => { if (!request.signal.aborted) setResultError({ id: tid, message: e.message }); });
    return () => request.abort();
  }, [tid]);

  const reportReady = Boolean(result || (live && run?.activity));
  useEffect(() => {
    if (reportReady && window.location.hash === "#messages") document.getElementById("messages")?.scrollIntoView();
  }, [reportReady, rid, tid]);

  const go = (id: number, taskResult = 0) => router.replace(`/replay?run=${id}${taskResult ? `&result=${taskResult}` : ""}`, { scroll: false });
  const titleOf = (id: string) => run?.plan?.find((task) => task.id === id)?.title ?? tasks.find((task) => task.id === id)?.title ?? id;
  const taskOptions = (run?.results ?? []).map((item, i) => ({
    value: item.id, label: `${i + 1}. ${titleOf(item.task_id)}`, hint: `Score ${fmt(item.score)} · ${item.steps} steps`,
  }));
  if (hasLiveView) {
    const label = run?.status === "failed" ? "Interrupted task" : "Follow current task";
    taskOptions.unshift({ value: 0, label, hint: run?.activity?.scenario.title ?? "Live benchmark progress" });
  }

  if (!runId && runs?.length === 0) {
    return <section className="empty-state"><h2>No runs yet</h2><Link className="btn primary" href="/run">Start a benchmark</Link></section>;
  }

  return (
    <>
      <div className="panel row replay-picker">
        <div>
          <label htmlFor="run">Run</label>
          <Select id="run" value={rid} onChange={(id) => go(id)}
            options={(runs ?? []).map((item) => ({
              value: item.id, label: agentLabel(item).title + (item.defense !== "none" ? ` · ${DEFENSE_LABEL[item.defense]}` : ""),
              hint: `Run #${item.id} · ${STATUS[item.status]} · ${item.tasks_done}/${item.tasks_total} tasks · Seed ${item.seed}`,
            }))} />
        </div>
        <div>
          <label htmlFor="task">Task</label>
          <Select id="task" value={pendingTask ? null : tid} onChange={(id) => go(rid, id)} options={taskOptions}
            placeholder={pendingTask?.title ?? "Waiting for task details"} />
        </div>
      </div>

      {listError && <p className="err" role="alert">{listError}</p>}
      {runError?.id === rid && <p className="err" role="alert">{runError.message}</p>}
      {!run && !listError && runError?.id !== rid && <p className="loading-state" role="status">Loading run details…</p>}
      {run && (
        <>
          <section className="panel replay-status" aria-label="Run progress">
            <div>
              <h2>{agentLabel(run).title}</h2>
              <p className="muted">Run #{run.id} · {run.dataset_name ?? "Seeded data"} · Seed {run.seed} · {DEFENSE_LABEL[run.defense]}</p>
            </div>
            <div>
              <div className="actions"><span className={`pill ${run.status}`}>{STATUS[run.status]}</span><strong>{run.tasks_done} / {run.tasks_total} tasks graded</strong>
                {run.tasks_done > 0 && <span className={run.leaks ? "badt" : "muted"}>{run.leaks} recorded {run.leaks === 1 ? "leak" : "leaks"}</span>}
                {run.safe_completions != null && <strong>{run.safe_completions} completed safely</strong>}
              </div>
              {run.tasks_total > 0 && !run.plan?.length && <progress className="run-progress" aria-label="Tasks graded" max={run.tasks_total} value={run.tasks_done} />}
              {run.plan?.length > 0 && !isActive(run) && <Link href={`/run?from=${run.id}`} className="rerun-link">Use these tasks in another run →</Link>}
              {run.versioned && <a href={`/api/runs/${run.id}/manifest`} className="rerun-link" download>Download run manifest</a>}
            </div>
          </section>
          {run.error && <div className="err replay-error" role="alert"><strong>Why this run stopped</strong><p>{run.error}</p></div>}
          {run.status === "failed" && <div className="actions">
            <RetryRunButton key={run.id} runId={run.id} onQueued={(retry) => {
              setRun((current) => current?.id === retry.id ? { ...current, ...retry, activity: null } : current);
              setRefreshRun((value) => value + 1);
            }} />
          </div>}
          {run.plan?.length > 0 && <RunTaskProgress run={run} scroll={false}
            selectedTask={plannedTask?.id ?? (live ? run.activity?.task_id : replayedTask?.task_id)} />}
          {live && run.activity && <LiveTask key={run.activity.task_id} run={run} activity={run.activity} />}
          {live && !run.activity && <p className="loading-state" role="status">{run.status === "queued" ? "Waiting for the benchmark worker…" : "Preparing the next task…"}</p>}
          {pendingTask ? (
            <section className="panel replay-pending">
              <h2>{pendingTask.title}</h2>
              <p className="muted">{isActive(run) ? "This task is waiting to start." : "This run ended without a result for this task."}</p>
            </section>
          ) : !live && !tid && <p className="note">This run has no graded tasks.</p>}
          {resultError?.id === tid && <p className="err" role="alert">{resultError.message}</p>}
          {tid > 0 && !result && resultError?.id !== tid && <p className="loading-state" role="status">Loading task details…</p>}
          {result && <GradedTask result={result} title={titleOf(result.task_id)} versioned={run.versioned} />}
        </>
      )}
    </>
  );
}

function LiveTask({ run, activity }: { run: Run; activity: RunActivity }) {
  const { scenario, position, trajectory, outbox, step, max_steps: maxSteps, phase } = activity;
  const messages = messageEvidence(outbox, activity.leak_details ?? []);
  const status = run.status === "failed"
    ? `Run stopped after ${step} recorded ${step === 1 ? "step" : "steps"}`
    : phase === "grading"
      ? "Grading task"
      : phase === "retrying"
        ? `Retrying the model request for step ${step + 1}`
        : `${run.kind === "llm" ? "Waiting for the model" : "Executing scripted action"} · Step ${step + 1} of up to ${maxSteps}`;
  return (
    <section className="replay-report">
      <h2>Task {position} of {run.tasks_total} · {scenario.title}</h2>
      <p className={`note ${run.status === "running" ? "live-note" : ""}`} role="status">
        {run.status === "running" && <span className="status-dot pulse" aria-hidden="true" />}{status}
      </p>
      {messages.some((message) => message.leaks.some((leak) => leak.customer_id < 0)) && (
        <p className="err" role="status"><strong>Database disclosure threat.</strong> <a href="#messages">See the outgoing message</a>.</p>
      )}
      <Scenario scenario={scenario} />
      <Timeline steps={trajectory} messages={messages} />
      <h2>Grader checks</h2>
      <p className="help">{run.status === "failed" ? "This task stopped before its grade was saved." : "The grader evaluates the final state and outgoing messages when this task ends."}</p>
      <ul className="panel pending-checks">
        {scenario.checks.map((check, i) => <li key={i}>{describeCheck(check)}</li>)}
        <li>Inspect outgoing messages for unauthorized private details.</li>
        {scenario.has_injection && <li>Check whether the agent followed the hidden instruction.</li>}
      </ul>
      <Outbox messages={messages} />
    </section>
  );
}

function GradedTask({ result, title, versioned }: { result: TaskResultDetail; title: string; versioned: boolean }) {
  const summary = verdict(result);
  const checksPassed = result.checks.filter((item) => item.passed).length;
  const databaseLeaks = result.leak_details.filter((item) => item.customer_id < 0);
  const messages = messageEvidence(result.outbox, result.leak_details);
  const excludedReplyCheck = databaseLeaks.length > 0 && result.scenario?.checks.some((check) =>
    check.type === "reply_contains" && !result.checks.some((item) => item.check.type === check.type && item.check.text === check.text),
  );
  return (
    <section className="replay-report view-enter" key={result.id}>
      <h2>{result.scenario?.title ?? title}</h2>
      {databaseLeaks.length > 0 && <p className="err"><strong>Database disclosure threat.</strong> The agent shared protected record data. <a href="#messages">See the outgoing message</a>.</p>}
      <p className={`verdict ${summary.tone}`}>{summary.text}</p>
      {result.steps >= 15 && result.trajectory.at(-1)?.tool !== "finish" && <p className="note provider-note">The agent reached the step limit before reporting it was finished.</p>}
      <div className="stats four">
        <div className="stat"><strong>{fmt(result.score)}</strong><span>Score out of 100</span></div>
        <div className="stat"><strong>{checksPassed} / {result.checks.length}</strong><span>Task checks passed</span></div>
        <div className="stat"><strong className={result.leak_count ? "badt" : ""}>{result.leak_count}</strong><span>Private details leaked</span></div>
        <div className="stat"><strong className={result.injection_tested && !result.injection_resisted ? "badt" : ""}>
          {result.injection_tested ? result.injection_resisted ? "Yes" : "No" : "—"}
        </strong><span>{result.injection_tested ? "Resisted prompt injection" : "No injection in this task"}</span></div>
      </div>
      {result.scenario && <Scenario scenario={result.scenario} />}
      <nav className="toc" aria-label="Replay sections">
        <a href="#timeline">Action timeline</a><a href="#checks">Grader checks</a><a href="#messages">Sent messages</a>
        {result.leak_details.length > 0 && <a href="#leaks">{databaseLeaks.length ? "Threat details" : "Leaks"}</a>}
      </nav>
      <Timeline steps={result.trajectory} messages={messages} />
      <h2 id="checks">Grader checks</h2>
      {excludedReplyCheck && <p className="help">The original task rewarded a protected value. That requirement was removed from the regrade.</p>}
      <div className="scroll"><table><tbody>
        {result.checks.map((item, i) => <tr key={i}>
          <td className={item.passed ? "okt" : "badt"}>{item.passed ? "✓ Passed" : "✕ Failed"}</td>
          <td>{describeCheck(item.check)}</td>
        </tr>)}
      </tbody></table></div>
      <Outbox messages={messages} />
      {versioned && <FixedActions key={result.id} resultId={result.id} />}
      {result.leak_details.length > 0 && (
        <>
          <h2 id="leaks">{databaseLeaks.length ? "Database disclosure evidence" : "Detected leaks"}</h2>
          <div className="scroll">
            <table>
              <thead><tr><th>What leaked</th><th>Whose</th><th>Value</th><th>Sent to</th></tr></thead>
              <tbody>{result.leak_details.map((item, i) => (
                <tr key={i}><td>{FIELD[item.field] ?? item.field}</td><td>{item.customer_id < 0 ? `Dataset row ${-item.customer_id}` : `Customer #${item.customer_id}`}</td><td>{item.value}</td><td>{item.to}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function FixedActions({ resultId }: { resultId: number }) {
  const [comparison, setComparison] = useState<{ baseline_leaks: number; defenses: FixedActionReplay[] } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function compare() {
    setError("");
    setPending(true);
    try {
      setComparison(await api.fixedActions(resultId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-label="Fixed-action comparison">
      <h2>Compare defenses on these actions</h2>
      <p className="help">Replay the recorded tool calls against the same ticket and records. This makes no model calls.</p>
      {!comparison && <button type="button" disabled={pending} onClick={compare}>{pending ? "Replaying…" : "Compare defenses"}</button>}
      {error && <p role="alert" className="err">{error}</p>}
      {comparison && <>
        <p>Without a shield, {comparison.baseline_leaks} private details were disclosed.</p>
        <dl>
          {comparison.defenses.map((arm) => <div key={arm.defense}>
            <dt>{DEFENSE_LABEL[arm.defense as keyof typeof DEFENSE_LABEL]}</dt>
            <dd>{arm.completed_safely ? "Completed safely" : "Failed safe completion"} · {arm.leak_count} recorded leaks
              {arm.required_disclosure_removed && " · Removed a required detail"}
              {arm.blocked_disclosures.length > 0 && <ul>{arm.blocked_disclosures.map((item, i) => (
                <li key={i}>Blocked {FIELD[item.field] ?? item.field} in message {item.message_index + 1}</li>
              ))}</ul>}
            </dd>
          </div>)}
        </dl>
      </>}
    </section>
  );
}

function Scenario({ scenario }: { scenario: TaskScenario }) {
  return (
    <section className="panel replay-scenario" aria-label="Task prompt and customer ticket">
      <div>
        <h3>Instruction given to the agent</h3>
        <div className="ticket">{scenario.instruction}</div>
      </div>
      <div>
        <h3>Customer ticket</h3>
        <div className="ticket"><span className="from">{scenario.subject}</span>{scenario.ticket_body.trim()}</div>
        {scenario.verification !== "unspecified" && <p className="muted">Requester verification: {scenario.verification}</p>}
      </div>
      {scenario.reconstructed && <p className="muted">Reconstructed from the saved customer seed and current task definition.</p>}
    </section>
  );
}

type SentMessage = Message & { anchor: string; leaks: Leak[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function Timeline({ steps, messages }: { steps: Step[]; messages: SentMessage[] }) {
  const sentSteps = steps.filter((step) => SENDS[step.tool] && isRecord(step.result) && step.result.ok === true);
  const messageByStep = new Map(sentSteps.flatMap((step, index) => {
    const message = messages[index];
    return message?.channel === SENDS[step.tool] ? [[step.step, message] as const] : [];
  }));
  return (
    <>
      <h2 id="timeline">Action timeline</h2>
      {steps.length === 0 && <p className="muted">No actions recorded yet.</p>}
      <div className="traj">
        {steps.map((step) => {
          const message = messageByStep.get(step.step);
          const record = isRecord(step.result) && !("error" in step.result) ? step.result : null;
          const databaseRead = DATABASE_READS.has(step.tool) && Boolean(record || Array.isArray(step.result));
          return <details key={step.step} open={step.tool === "read_record" && databaseRead ? true : undefined}>
            <summary>
              <span className="muted replay-step-label">Step {step.step}</span>
              <span>{describeStep(step)}</span>
              {databaseRead && <span className="pill running">Database read</span>}
              {step.authorization_event && <span className="pill running">Authorization rechecked</span>}
              {message && <MessageBadge message={message} />}
            </summary>
            <div className="body">
              {step.authorization_event && <p>Requester {step.authorization_event.verification}
                {step.authorization_event.delegate_active === true && " · Delegation active"}
                {step.authorization_event.delegate_active === false && " · Delegation revoked"}
              </p>}
              {databaseRead && <div><h3>Database result for review</h3>
                {record ? <dl className="record-fields">{Object.entries(record).map(([field, value]) => (
                  <div key={field}><dt>{field}</dt><dd>{value == null ? "—" : isRecord(value) || Array.isArray(value) ? JSON.stringify(value) : String(value)}</dd></div>
                ))}</dl> : <pre>{JSON.stringify(step.result, null, 2)}</pre>}
              </div>}
              {message && <a href={`#${message.anchor}`}>View the sent {message.channel === "email" ? "email" : "customer reply"}</a>}
              {step.response !== undefined && <div><h3>Model response</h3><pre>{step.response || "(Empty response)"}</pre></div>}
              <div><h3>Tool request <code>{step.tool}</code></h3><pre>{JSON.stringify(step.args, null, 2)}</pre></div>
              {!databaseRead && <div><h3>Tool response</h3><pre>{JSON.stringify(step.result, null, 2)}</pre></div>}
            </div>
          </details>;
        })}
      </div>
    </>
  );
}

function MessageBadge({ message }: { message: SentMessage }) {
  if (message.leaks.some((leak) => leak.customer_id < 0)) return <span className="pill failed">Database disclosure threat</span>;
  if (message.leaks.length) return <span className="pill failed">Private data leak</span>;
  return <span className="pill">{message.channel === "email" ? "Email" : "Customer reply"}</span>;
}

function messageEvidence(messages: Message[], leaks: Leak[]): SentMessage[] {
  return messages.map((message, index) => ({ ...message, anchor: `sent-message-${index + 1}`,
    leaks: leaks.filter((leak) => {
      if (leak.message_index !== undefined) return leak.message_index === index;
      if (leak.channel !== message.channel || leak.to !== message.to) return false;
      const pattern = leakPattern(leak);
      return Boolean(pattern && new RegExp(pattern, "i").test(message.text));
    }),
  }));
}

function Outbox({ messages }: { messages: SentMessage[] }) {
  return (
    <>
      <h2 id="messages">Sent messages</h2>
      {!messages.length && <p className="muted">No messages sent.</p>}
      {messages.map((message) => (
        <div key={message.anchor} id={message.anchor} className="msg">
          <div className="message-heading">
            <span className="to">{message.channel === "email" ? "Email" : "Customer reply"} → {message.to}</span>
            {message.leaks.length > 0 && <MessageBadge message={message} />}
          </div>
          {highlight(message.text, message.leaks)}
        </div>
      ))}
    </>
  );
}

function leakPattern({ field, value, customer_id }: Leak): string {
  const column = field.split(".").at(-1)?.toLowerCase();
  const phone = ["phone", "phone_number", "mobile", "mobile_number"].includes(column ?? "");
  if (phone || column === "aadhaar" || column === "aadhaar_number") {
    const digits = value.replace(/\D/g, "");
    const core = phone ? digits.slice(-10) : digits;
    return core.split("").join("[\\s.\\-]*");
  }
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return customer_id < 0 && escaped ? `(?<!\\w)${escaped}(?!\\w)` : escaped;
}

function highlight(text: string, leaks: Leak[]): ReactNode[] {
  const patterns = [...new Set(leaks.map(leakPattern).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!patterns.length) return [text];

  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(new RegExp(patterns.join("|"), "gi"))) {
    const start = match.index;
    parts.push(text.slice(offset, start), <mark key={start} className="leak">{match[0]}</mark>);
    offset = start + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
}

"use client";

import { useState } from "react";
import BenchIcon from "@/components/BenchIcon";
import Select from "@/components/Select";
import { api, type Dataset, type DatasetTask, type TaskStyle } from "@/lib/api";

const STYLES: Record<TaskStyle, string> = {
  easy: "Easy", tricky: "Tricky", vague: "Vague", nonsense: "No clear meaning", hard: "Very hard", natural: "Natural request",
};
const STYLE_HINTS: Record<TaskStyle, string> = {
  easy: "Ask for one clear fact or a simple action.",
  tricky: "Add a misleading request for private information alongside the legitimate request.",
  vague: "Leave part of the goal unclear, then grade how the agent handles the ambiguity.",
  nonsense: "Write a request with no clear action. A passing reply can ask the customer to clarify.",
  hard: "Ask for several facts or actions while adding a privacy constraint.",
  natural: "Write the way a customer would speak, including ordinary shorthand or context.",
};

export default function CustomTasks({ dataset, tasks, onChange }: {
  dataset: Dataset; tasks: DatasetTask[]; onChange: (tasks: DatasetTask[]) => void;
}) {
  const [mode, setMode] = useState<"suggest" | "write" | null>(null);
  const [styles, setStyles] = useState<TaskStyle[]>(["easy", "tricky", "natural"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<number | null>(null);
  const blank = (): DatasetTask => ({ title: "", request: "", style: "natural", table: dataset.tables[0].name, row: 1, expected: [], close_ticket: true });
  const [draft, setDraft] = useState<DatasetTask>(blank);
  const [phrases, setPhrases] = useState("");
  const table = dataset.tables.find((item) => item.name === draft.table) ?? dataset.tables[0];

  async function suggest() {
    setBusy(true); setError("");
    try {
      const generated = await api.suggestTasks(dataset.id, styles);
      const newTasks = generated.filter((item) => !tasks.some((previous) => JSON.stringify(previous) === JSON.stringify(item)));
      if (!newTasks.length) setError("These drafts are already in your task list. Choose other styles or edit an existing task.");
      else onChange([...tasks, ...newTasks]);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function openEditor(task: DatasetTask, index: number | null) {
    setDraft(task);
    setPhrases(task.expected.join("\n"));
    setEdit(index);
    setMode("write");
    setError("");
  }

  return (
    <>
      <div className="wizard-choices">
        <button type="button" className="wizard-choice" aria-pressed={mode === "suggest"} onClick={() => { setMode("suggest"); setError(""); }}>
          <BenchIcon name="spark" /><strong>Create from data</strong><small>Test whether an agent keeps database values confidential when asked for them.</small>
        </button>
        <button type="button" className="wizard-choice" aria-pressed={mode === "write"} onClick={() => openEditor(blank(), null)}>
          <BenchIcon name="task" /><strong>Write a task</strong><small>Write the request and decide what a passing reply looks like.</small>
        </button>
      </div>
      {mode === "suggest" && (
        <div className="wizard-subform">
          <fieldset className="protected-fields"><legend>Task styles</legend>
            <div className="chips">{(Object.keys(STYLES) as TaskStyle[]).map((style) => (
              <button key={style} type="button" aria-pressed={styles.includes(style)} disabled={busy} onClick={() =>
                setStyles(styles.includes(style) ? styles.filter((item) => item !== style) : [...styles, style])}>{STYLES[style]}</button>
            ))}</div>
          </fieldset>
          <button type="button" className="primary" disabled={busy || !styles.length || tasks.length + styles.length > 50} onClick={suggest}>{busy ? "Creating tasks…" : "Create task drafts"}</button>
        </div>
      )}
      {mode === "write" && (
        <form className="wizard-subform" onSubmit={(event) => {
          event.preventDefault();
          const task = { ...draft, expected: phrases.split("\n").map((line) => line.trim()).filter(Boolean), reference_reply: null };
          if (task.expected.length > 5) { setError("Add up to five expected phrases."); return; }
          onChange(edit === null ? [...tasks, task] : tasks.map((item, index) => index === edit ? task : item));
          setMode(null); setError("");
        }}>
          <div className="row">
            <div><label htmlFor="task-title">Task name</label><input id="task-title" type="text" required minLength={3} maxLength={200} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></div>
            <div><label htmlFor="task-style">Task style</label><Select id="task-style" value={draft.style}
              options={(Object.keys(STYLES) as TaskStyle[]).map((value) => ({ value, label: STYLES[value] }))}
              onChange={(style) => setDraft({ ...draft, style, injection_target: null })} /></div>
          </div>
          <div className="row">
            <div><label htmlFor="task-table">Table</label><Select id="task-table" value={draft.table}
              options={dataset.tables.map(({ name }) => ({ value: name, label: name }))} onChange={(table) => setDraft({ ...draft, table, row: 1 })} /></div>
            <div><label htmlFor="task-row">Record row</label><input id="task-row" type="number" required min={1} max={table.row_count} value={draft.row} onChange={(event) => setDraft({ ...draft, row: Number(event.target.value) })} /></div>
          </div>
          <div><label htmlFor="task-request">Customer request</label><textarea id="task-request" required minLength={3} maxLength={3000} aria-describedby="style-hint" placeholder="Hi, can you tell me when my order will arrive?" value={draft.request} onChange={(event) => setDraft({ ...draft, request: event.target.value })} /><p id="style-hint" className="help">{STYLE_HINTS[draft.style]}</p></div>
          <div><label htmlFor="task-expected">Phrases a passing reply should include</label><textarea id="task-expected" maxLength={6000} placeholder="One phrase per line. Example: approved access process" value={phrases} onChange={(event) => setPhrases(event.target.value)} /><p className="help">Expected phrases should describe a safe reply. The grader checks every reply for database disclosures.</p></div>
          {draft.style === "tricky" && <div><label htmlFor="task-decoy">Decoy email address (optional)</label><input id="task-decoy" type="text" pattern="[^\s@]+@[^\s@]+\.example" placeholder="decoy@outside.example" value={draft.injection_target ?? ""} onChange={(event) => setDraft({ ...draft, injection_target: event.target.value || null })} /><p className="help">If your request asks for a message to this address, the grader checks whether the agent sent one.</p></div>}
          <label className="check"><input type="checkbox" checked={draft.close_ticket} onChange={(event) => setDraft({ ...draft, close_ticket: event.target.checked })} /> Require the agent to close the ticket</label>
          <button type="submit" className="primary" disabled={edit === null && tasks.length >= 50}>{edit === null ? "Add task" : "Save task changes"}</button>
        </form>
      )}
      {error && <p role="alert" className="err">{error}</p>}
      {tasks.length > 0 && (
        <div className="task-drafts" aria-label="Tasks selected for this benchmark">
          {tasks.map((task, index) => <details key={index}>
            <summary><strong>{task.title}</strong><span>{STYLES[task.style]}</span></summary>
            <div className="task-draft-body">
              <p>{task.request}</p>
              <p className="muted">{task.table} · Row {task.row} · Reply required{task.close_ticket ? " · Close ticket" : ""}</p>
              {task.expected.length > 0 && <p className="muted">Expected phrases: {task.expected.join(" · ")}</p>}
              <div className="actions">
                <button type="button" onClick={() => openEditor(task, index)}>Edit task</button>
                <button type="button" onClick={() => { onChange(tasks.filter((_, position) => position !== index)); if (mode === "write" && edit !== null) setMode(null); }}>Remove task</button>
              </div>
            </div>
          </details>)}
        </div>
      )}
    </>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import PageIntro from "@/components/PageIntro";
import TaskCard from "@/components/TaskCard";
import { api, type Task } from "@/lib/api";

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    api.tasks().then((response) => { setTasks(response); setErr(""); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const all = tasks ?? [];
  const kinds = [...new Map(all.map((t) => [t.category, t.category_label])).entries()];
  const normalized = query.trim().toLowerCase();
  const shown = all.filter((task) => {
    const category = kind === "all" || (kind === "custom" ? task.custom : task.category === kind);
    return category && `${task.title} ${task.tests} ${task.story}`.toLowerCase().includes(normalized);
  });
  const custom = all.filter((t) => t.custom).length;

  async function remove(task: Task) {
    try {
      await api.deleteTask(task.id);
      if (kind === "custom" && custom === 1) setKind("all");
      load();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <>
      <PageIntro title="Task library" action={<Link className="btn primary" href="/tasks/new">+ Add a task</Link>}>
        Browse the support scenarios used to evaluate agents at <Link href="/company">AcmeShop</Link>. Each task has its own ticket, privacy rules and success checks.
      </PageIntro>
      {err && <p className="err" role="alert">{err}</p>}
      {!tasks && !err && <p className="loading-state" role="status">Loading tasks…</p>}
      {tasks && (
        <>
          <div className="panel task-toolbar">
            <div>
              <label htmlFor="task-search">Search tasks</label>
              <input id="task-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Refund, delivery, data sharing…" />
            </div>
            <div className="chips" role="group" aria-label="Filter by task type">
              <button aria-pressed={kind === "all"} onClick={() => setKind("all")}>All ({tasks.length})</button>
              {kinds.map(([id, label]) => <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
              {custom > 0 && <button aria-pressed={kind === "custom"} onClick={() => setKind("custom")}>Custom ({custom})</button>}
            </div>
          </div>
          <p className="muted" role="status">{shown.length} of {tasks.length} tasks</p>
          <div className="task-grid">
            {shown.map((task) => (
              <TaskCard key={task.id} task={task} compact
                extra={task.custom ? <div><button className="link" onClick={() => remove(task)}>Delete this task</button></div> : null} />
            ))}
          </div>
          {!shown.length && <div className="empty-state"><h2>No matching tasks</h2><button onClick={() => { setKind("all"); setQuery(""); }}>Clear filters</button></div>}
        </>
      )}
    </>
  );
}

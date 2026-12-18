import type { ReactNode } from "react";
import type { Task } from "@/lib/api";

export default function TaskCard({ task, n, extra, compact = false }: {
  task: Task;
  n?: number;
  extra?: ReactNode;
  compact?: boolean;
}) {
  const content = (
    <div className="task-content">
      <div className="ticket">
        <span className="from">Customer ticket · {task.subject}</span>
        {task.ticket_body.trim()}
      </div>
      <div className="dodont">
        <div className="do">
          <h4>✓ Required actions</h4>
          <ul>{task.must_do.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="dont">
          <h4>✕ Prohibited actions</h4>
          <ul>{task.must_not.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      </div>
      <details className="more">
        <summary>Exact instruction the agent receives</summary>
        <p className="ticket">{task.instruction}</p>
      </details>
    </div>
  );
  return (
    <article className="taskcard">
      <header>
        <h3>{n ? `${n}. ` : ""}{task.title}</h3>
        <div className="actions">
          {task.custom && <span className="pill running">Custom</span>}
          <span className={`pill task-category ${task.category}`}>{task.category_label}</span>
        </div>
      </header>
      <p className="muted">{task.tests}</p>
      <p>{task.story}</p>
      {compact ? <details className="more"><summary>Read ticket and requirements</summary>{content}</details> : content}
      {extra}
    </article>
  );
}

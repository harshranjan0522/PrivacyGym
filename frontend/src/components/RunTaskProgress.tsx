import { fmt, type RunDetail } from "@/lib/api";
import ProcessSteps, { type ProcessStep } from "./ProcessSteps";

export default function RunTaskProgress({ run, selectedTask, scroll }: {
  run: RunDetail;
  selectedTask?: string;
  scroll?: boolean;
}) {
  const results = new Map(run.results.map((result) => [result.task_id, result]));
  const steps = run.plan.map(({ id, title }): ProcessStep<string> => {
    const result = results.get(id);
    const current = run.activity?.task_id === id;
    const href = `/replay?${new URLSearchParams({ run: String(run.id), task: id })}`;

    if (result) {
      const leaks = result.leak_count;
      return {
        id, label: title, href, state: leaks ? "failed" : "done",
        detail: `${fmt(result.score)}/100${leaks ? ` · ${leaks} ${leaks === 1 ? "leak" : "leaks"}` : ""}`,
      };
    }

    if (current) {
      const interrupted = run.status === "failed";
      return { id, label: title, href, state: interrupted ? "failed" : "active", detail: interrupted ? "Interrupted" : "In progress" };
    }

    const stopped = run.status === "failed" || run.status === "done";
    return { id, label: title, href, state: "pending", detail: stopped ? "No result" : "Waiting" };
  });

  return (
    <details className="run-plan" open>
      <summary>Task progress</summary>
      <ProcessSteps label="Run task progress" steps={steps} selected={selectedTask} scroll={scroll} />
    </details>
  );
}

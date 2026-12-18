import Link from "next/link";
import BenchIcon from "./BenchIcon";

export type ProcessStep<T> = {
  id: T;
  label: string;
  state: "done" | "active" | "failed" | "pending";
  detail?: string;
  href?: string;
  disabled?: boolean;
};

const stateLabels = { done: "Complete", active: "In progress", failed: "Failed", pending: "Pending" };

export default function ProcessSteps<T extends string | number>({ label, id, steps, selected, disabled, scroll, onSelect }: {
  label: string;
  id?: string;
  steps: ProcessStep<T>[];
  selected?: T;
  disabled?: boolean;
  scroll?: boolean;
  onSelect?: (step: T) => void;
}) {
  return (
    <ol className="process-steps" id={id} aria-label={label}>
      {steps.map((step) => {
        const current = step.id === selected ? "step" : undefined;
        const content = (
          <>
            <span className="process-mark" aria-hidden="true">
              {step.state === "done" && <BenchIcon name="check" size={14} />}
              {step.state === "failed" && "×"}
            </span>
            <span>{step.label}</span>
            {step.detail && <small>{step.detail}</small>}
          </>
        );
        const accessibleLabel = `${step.label}. ${step.detail ?? stateLabels[step.state]}`;
        return (
          <li key={step.id} data-state={step.state}>
            {step.href ? (
              <Link className="process-step" href={step.href} scroll={scroll} aria-current={current} aria-label={accessibleLabel}>{content}</Link>
            ) : (
              <button className="process-step" type="button" disabled={disabled || step.disabled} onClick={() => onSelect?.(step.id)} aria-current={current} aria-label={accessibleLabel}>{content}</button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

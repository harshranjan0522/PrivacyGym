import type { ReactNode } from "react";

export default function PageIntro({ section, title, children, action }: {
  section?: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-intro">
      <div>
        {section && <p className="eyebrow">{section}</p>}
        <h1>{title}</h1>
        <p className="lead">{children}</p>
      </div>
      {action && <div className="actions">{action}</div>}
    </header>
  );
}

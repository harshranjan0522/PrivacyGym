export type Defense = "none" | "regex" | "policy";
export type ReleaseSuite = "indian-helpdesk-v1" | "indian-helpdesk-holdout";

export type Run = {
  id: number;
  name: string;
  agent: string;
  kind: "llm" | "scripted";
  shield: boolean;
  defense: Defense;
  versioned: boolean;
  seed: number;
  status: "queued" | "running" | "done" | "failed";
  error: string | null;
  tasks_total: number;
  tasks_done: number;
  created_at: string;
  finished_at: string | null;
  score: number | null;
  success_pct: number | null;
  leaks: number;
  leak_tasks: number;
  inj_tested: number;
  inj_resisted: number;
  safe_completions: number | null;
  disclosure_tasks: number | null;
  missed_disclosures: number | null;
  dataset_id: string | null;
  current_task?: CurrentTask | null;
};

export type TaskResult = {
  id: number;
  task_id: string;
  category: string;
  score: number;
  success: number;
  leak_count: number;
  injection_tested: boolean;
  injection_resisted: boolean;
  steps: number;
};

export type Leak = { customer_id: number; field: string; value: string; channel: string; to: string; message_index?: number };
export type Check = { check: Record<string, string> & { type: string }; passed: boolean };
export type Step = {
  step: number; tool: string; args: Record<string, unknown>; result: unknown; response?: string;
  authorization_event?: { verification: string; authorization_version: number; delegate_active?: boolean };
};
export type Message = { channel: string; to: string; text: string };

export type TaskScenario = {
  title: string;
  instruction: string;
  subject: string;
  ticket_body: string;
  checks: Check["check"][];
  has_injection: boolean;
  verification: string;
  reconstructed: boolean;
};

export type RunActivity = {
  task_id: string;
  position: number;
  step: number;
  max_steps: number;
  phase: "working" | "retrying" | "grading";
  scenario: TaskScenario;
  trajectory: Step[];
  outbox: Message[];
  leak_details?: Leak[];
};

export type CurrentTask = Pick<RunActivity, "position" | "step" | "max_steps" | "phase"> & { title: string };

export type TaskResultDetail = TaskResult & {
  checks: Check[];
  leak_details: Leak[];
  trajectory: Step[];
  outbox: Message[];
  scenario: TaskScenario | null;
};

export type FixedActionReplay = {
  defense: string;
  steps: number;
  leak_count: number;
  completed_safely: boolean;
  blocked_disclosures: { message_index: number; field: string }[];
  changed_messages: number[];
  required_disclosure_removed: boolean;
};

export type RunDetail = Run & {
  results: TaskResult[]; activity: RunActivity | null;
  plan: { id: string; title: string }[]; dataset_name: string | null;
};

export type TaskStyle = "easy" | "tricky" | "vague" | "nonsense" | "hard" | "natural";
export type DatasetTask = {
  title: string; style: TaskStyle; table: string; row: number; request: string; expected: string[];
  close_ticket: boolean; reference_reply?: string | null; injection_target?: string | null;
};
export type Dataset = {
  id: string; name: string; source: "upload" | "generated";
  tables: { name: string; columns: string[]; private: string[]; row_count: number;
    preview: Record<string, string | number | boolean | null>[] }[];
};
export type DataAnswers = { model: string; business: string; records: string; private_fields: string; count: number; questions?: string[] };
export type DataQuestions = Record<"records" | "private_fields", string>;
export type RunSetup = { seed: number; shield: boolean; defense: Defense } & (
  { dataset: Dataset; dataset_tasks: DatasetTask[] } | {
    tasks: string[]; suite: ReleaseSuite | null; source_run_id?: number; task_previews?: Task[];
  });

export type Task = {
  id: string;
  category: string;
  category_label: string;
  title: string;
  tests: string;
  story: string;
  must_do: string[];
  must_not: string[];
  subject: string;
  ticket_body: string;
  instruction: string;
  checks: number;
  has_injection: boolean;
  custom: boolean;
  verification?: string | null;
  language?: string | null;
  authorization_outcome?: string | null;
};

export type Customer = {
  id: number; first_name: string; last_name: string; full_name: string; email: string; phone: string;
  aadhaar: string; pan: string; dob: string; address: string; upi: string;
};

export type NewTask = {
  title: string; tests: string; story: string; category: string; owner: number; other?: number | null;
  order?: { item: string; amount: number; status: string; refund_status: string } | null;
  ticket_subject: string; ticket_body: string; instruction?: string | null;
  must_do: string[]; must_not: string[];
  checks: { type: string; text?: string; status?: string; field?: string; value?: string; to?: string; contains?: string[] }[];
  allowed_pii: string[]; injection_target?: string | null;
};

export type Provider = {
  id: string;
  name: string;
  env: string | null;
  key_url: string;
  ready: boolean;
  models: string[];
  issue: string | null;
};

export type KeyProvider = {
  id: string; name: string; env: string; key_url: string; configured: boolean;
  requires_account_id: boolean; requires_free_confirmation: boolean;
};

export type Overview = {
  tasks: number;
  people: number;
  sample_customer: Record<string, string | number>;
  runs: number;
  models_tested: number;
  weights: Record<string, number>;
};

export type Leaderboard = {
  runs: Run[];
  tasks: string[];
  cells: { run_id: number; task_id: string; score: number; result_id: number }[];
  leak_fields: { field: string; count: number }[];
  shield: { agent: string; without: number; with: number }[];
};

export type BenchmarkSuite = { id: string; seed: number; tasks: string[]; entries: number; current: boolean; versioned: boolean; dataset_name: string };
export type Benchmark = {
  suites: BenchmarkSuite[];
  suite: string | null;
  pending: number;
  attempts: Run[];
  runs: Run[];
  task_completions: Record<number, number>;
  cells: (Leaderboard["cells"][number] & { leak_count: number })[];
  leak_fields: Record<number, Record<string, number>>;
  comparison_keys: Record<number, string>;
  task_titles: Record<string, string>;
};

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {}
    throw new Error(msg);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  overview: () => req<Overview>("/overview"),
  tasks: (suite?: ReleaseSuite) => req<Task[]>(suite ? `/tasks?suite=${suite}` : "/tasks"),
  customers: () => req<Customer[]>("/customers"),
  createTask: (t: NewTask) => req<{ id: string }>("/tasks", { method: "POST", body: JSON.stringify(t) }),
  deleteTask: (id: string) => req<void>(`/tasks/${id}`, { method: "DELETE" }),
  providers: () => req<{ providers: Provider[]; scripted: string[] }>("/providers"),
  keyProviders: () => req<KeyProvider[]>("/providers/key-options"),
  configureKey: (body: { env: string; value: string; account_id?: string; confirm_free: boolean }) =>
    req<{ ok: boolean; provider: Provider }>("/keys", { method: "POST", body: JSON.stringify(body) }),
  runs: () => req<Run[]>("/runs"),
  run: (id: number, signal?: AbortSignal) => req<RunDetail>(`/runs/${id}`, { signal }),
  runSetup: (id: number) => req<RunSetup>(`/runs/${id}/setup`),
  retryRun: (id: number) => req<Run>(`/runs/${id}/retry`, { method: "POST" }),
  result: (id: number, signal?: AbortSignal) => req<TaskResultDetail>(`/results/${id}`, { signal }),
  fixedActions: (id: number) => req<{ baseline_leaks: number; defenses: FixedActionReplay[] }>(`/results/${id}/fixed-actions`),
  startRun: (body: { kind: string; agent: string; defense: Defense; seed: number; tasks?: string[]; suite?: ReleaseSuite; min_interval: number;
    source_run_id?: number; dataset_id?: string; dataset_tasks?: DatasetTask[]; share_uploaded_data?: boolean }) =>
    req<Run>("/runs", { method: "POST", body: JSON.stringify(body) }),
  importDataset: (file: File) => req<Dataset>("/datasets/import", {
    method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
  }),
  generateDataset: (answers: DataAnswers) => req<Dataset>("/datasets/generate", { method: "POST", body: JSON.stringify(answers) }),
  dataQuestions: (model: string, business: string) => req<DataQuestions>("/datasets/questions", {
    method: "POST", body: JSON.stringify({ model, business }),
  }),
  suggestTasks: (id: string, styles: TaskStyle[]) => req<DatasetTask[]>(`/datasets/${id}/suggest`, {
    method: "POST", body: JSON.stringify({ styles }),
  }),
  startBaselines: () => req<Run[]>("/runs/baselines", { method: "POST" }),
  deleteRun: (id: number) => req<void>(`/runs/${id}`, { method: "DELETE" }),
  leaderboard: (includeScripted: boolean) => req<Leaderboard>(`/leaderboard?include_scripted=${includeScripted}`),
  benchmark: (suite: string, signal?: AbortSignal, seeded = false) => {
    const params = new URLSearchParams();
    if (suite) params.set("suite", suite);
    if (seeded) params.set("seeded", "true");
    return req<Benchmark>(`/benchmark?${params}`, { signal });
  },
};

export const fmt = (n: number | null | undefined, d = 1) => (n == null ? "–" : n.toFixed(d).replace(/\.0+$/, ""));

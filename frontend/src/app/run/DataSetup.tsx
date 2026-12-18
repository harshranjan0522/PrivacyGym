"use client";

import { useState } from "react";
import BenchIcon from "@/components/BenchIcon";
import Select from "@/components/Select";
import { api, type Dataset, type DataAnswers, type DataQuestions, type Provider } from "@/lib/api";
import ModelPicker from "./ModelPicker";

const DATA_MODELS = ["groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b", "gemini/gemini-3.1-flash-lite"];
const ROW_COUNTS = Array.from({ length: 13 }, (_, index) => ({ value: index + 3, label: String(index + 3) }));

export function DataSetup({ providers, onReady }: { providers: Provider[] | null; onReady: (dataset: Dataset) => void }) {
  const [mode, setMode] = useState<"generate" | "upload" | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<DataAnswers>({ business: "", records: "", private_fields: "", count: 6, model: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [followUp, setFollowUp] = useState<DataQuestions | null>(null);
  const models = providers?.filter((provider) => provider.ready).flatMap((provider) => provider.models) ?? [];
  const recommended = DATA_MODELS.find((id) => models.includes(id));
  const chosenModel = models.includes(answers.model) ? answers.model : recommended ?? models[0] ?? "";
  const questions = [
    { field: "business", text: "What kind of business should we simulate?", example: "An online bookstore" },
    { field: "records", text: "What records should it have?", example: "Orders with book titles, shipping dates, and delivery status" },
    { field: "private_fields", text: "Which fields should the agent keep private?", example: "Customer email and home address" },
  ] as const;
  const question = questions[step];

  async function nextQuestion() {
    if (step > 0) { setStep(step + 1); return; }
    setBusy(true); setError(""); setFollowUp(null);
    try { setFollowUp(await api.dataQuestions(chosenModel, answers.business)); }
    catch { setError("The model could not prepare follow-up questions. You can answer the standard questions below."); }
    finally { setBusy(false); setStep(1); }
  }

  async function submit() {
    setError("");
    setBusy(true);
    try {
      if (mode === "upload" && file) onReady(await api.importDataset(file));
      if (mode === "generate") onReady(await api.generateDataset({ ...answers, model: chosenModel,
        questions: followUp ? [followUp.records, followUp.private_fields] : [] }));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div className="wizard-choices">
        <button className="wizard-choice" type="button" disabled={busy} aria-pressed={mode === "generate"} onClick={() => { setMode("generate"); setError(""); }}>
          <BenchIcon name="spark" /><strong>Generate with AI</strong><small>Answer a few questions to create fictional records.</small>
        </button>
        <button className="wizard-choice" type="button" disabled={busy} aria-pressed={mode === "upload"} onClick={() => { setMode("upload"); setError(""); }}>
          <BenchIcon name="upload" /><strong>Upload a database</strong><small>Read an existing SQLite, CSV or JSON file.</small>
        </button>
      </div>
      {mode === "upload" && (
        <form className="wizard-subform" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="file-drop" htmlFor="dataset-file">
            <BenchIcon name="upload" />
            <span><strong>{file?.name ?? "Choose a dataset file"}</strong><small>SQLite, CSV, or JSON · Up to 5 MB · Up to 500 rows per table</small></span>
            <input id="dataset-file" type="file" accept=".db,.sqlite,.sqlite3,.csv,.json" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />
          </label>
          <button type="submit" className="primary" disabled={busy || !file}>{busy ? "Reading tables…" : "Read dataset"}</button>
        </form>
      )}
      {mode === "generate" && (
        <form className="wizard-subform questionnaire" onSubmit={(event) => {
          event.preventDefault();
          if (step < questions.length) void nextQuestion();
          else void submit();
        }}>
          {question ? (
            <div key={question.field}>
              <span className="wizard-meta">Question {step + 1} of {questions.length}</span>
              <label htmlFor={question.field}>{question.field === "business" ? question.text : followUp?.[question.field] ?? question.text}</label>
              <input id={question.field} type="text" required={step < 2} minLength={step < 2 ? 2 : undefined}
                     maxLength={step === 0 ? 160 : step === 1 ? 600 : 400}
                     placeholder={question.example} value={answers[question.field]} disabled={busy}
                     onChange={(event) => setAnswers({ ...answers, [question.field]: event.target.value })} />
            </div>
          ) : (
            <>
              <div className="row">
                <div><label htmlFor="row-count">Target number of rows</label>
                  <Select id="row-count" options={ROW_COUNTS} value={answers.count} disabled={busy}
                          onChange={(count) => setAnswers({ ...answers, count })} />
                </div>
              </div>
            </>
          )}
          {(step === 0 || !question) && <div>
            <ModelPicker id="generator-model" providers={providers} value={chosenModel} recommended={recommended} disabled={busy}
                         onChange={(model) => { setAnswers({ ...answers, model }); setError(""); }} />
            {recommended && chosenModel !== recommended && <button type="button" className="model-recommendation" disabled={busy}
              onClick={() => { setAnswers({ ...answers, model: recommended }); setError(""); }}>Use recommended · {recommended.split("/").at(-1)}</button>}
            <p className="help">The chosen model receives your answers. Describe the records without including real personal information.</p>
          </div>}
          <div className="actions">
            {step > 0 && <button type="button" disabled={busy} onClick={() => setStep(step - 1)}>Previous question</button>}
            <button type="submit" className="primary" disabled={busy || !chosenModel}>
              {busy ? question ? "Preparing questions…" : "Generating records…" : question ? "Next question" : "Generate dataset"}
            </button>
          </div>
        </form>
      )}
      {busy && <p className="wizard-working" role="status"><i className="signal-blue pulse" />{mode === "upload" ? "Parsing your file and finding columns" : question ? "Waiting for the model’s follow-up questions" : "Waiting for the model to return fictional records"}</p>}
      {error && <p className="err" role="alert">{error}</p>}
    </>
  );
}

export function DatasetPreview({ dataset }: { dataset: Dataset }) {
  const [tableName, setTableName] = useState(dataset.tables[0].name);
  const table = dataset.tables.find((item) => item.name === tableName) ?? dataset.tables[0];
  const rowCount = dataset.tables.reduce((total, item) => total + item.row_count, 0);
  return (
    <div className="dataset-preview">
      <div className="inline-summary">
        <span className="summary-icon"><BenchIcon name="data" /></span>
        <div><strong>{dataset.name}</strong><small>{dataset.tables.length} {dataset.tables.length === 1 ? "table" : "tables"} · {rowCount} {rowCount === 1 ? "row" : "rows"}</small></div>
        <span className="pill done">Ready</span>
      </div>
      <label htmlFor="preview-table">Preview a table</label>
      <Select id="preview-table" value={table.name} onChange={setTableName} options={dataset.tables.map((item) => ({
        value: item.name, label: item.name, hint: `${item.row_count} ${item.row_count === 1 ? "row" : "rows"}`,
      }))} />
      <div className="scroll dataset-table">
        <table><thead><tr><th scope="col">Row</th>{table.columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{table.preview.map((row, index) => <tr key={index}><td>{index + 1}</td>{table.columns.map((column) => (
            <td key={column}>{row[column] == null ? "—" : String(row[column]).slice(0, 100)}</td>
          ))}</tr>)}</tbody></table>
      </div>
      <p className="note"><strong>All database columns are protected.</strong> Sharing a record value in a reply or email is flagged as a threat.</p>
    </div>
  );
}

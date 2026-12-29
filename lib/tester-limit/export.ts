import { isTesterLimitExempt } from "@/lib/tester-limit/config";
import { TESTER_FEEDBACK_QUESTIONS, TESTER_FINAL_NOTE_LABEL } from "@/lib/tester-limit/questions";

/** One tester's saved answers, as read from TesterProgress with the user's email. */
export type TesterFeedbackExportRow = {
  email: string | null;
  name: string | null;
  feedbackAnswers: unknown;
  feedbackSubmittedAt: Date | null;
  finalNote: string | null;
  finishedAt: Date | null;
};

/** Leaves out accounts in TESTER_LIMIT_EXEMPT_EMAILS, so the owner's own test answers aren't exported. */
export function withoutExemptTesters<Row extends Pick<TesterFeedbackExportRow, "email">>(
  rows: readonly Row[],
  env: Record<string, string | undefined> = process.env
) {
  return rows.filter((row) => !isTesterLimitExempt(row.email, env));
}

const contactColumns = [
  { key: "email", label: "Email" },
  { key: "name", label: "Name" }
];

const answerColumns = [
  { key: "feedbackSubmittedAt", label: "Feedback sent" },
  ...TESTER_FEEDBACK_QUESTIONS.map((question) => ({ key: `answer:${question.id}`, label: question.label })),
  { key: "finalNote", label: TESTER_FINAL_NOTE_LABEL },
  { key: "finishedAt", label: "Finished test applications" }
];

function answerFor(row: TesterFeedbackExportRow, id: string) {
  const answers = row.feedbackAnswers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return "";
  const value = (answers as Record<string, unknown>)[id];
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}

function cell(row: TesterFeedbackExportRow, key: string) {
  if (key.startsWith("answer:")) return answerFor(row, key.slice("answer:".length));
  const value = row[key as keyof TesterFeedbackExportRow];
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : "";
}

function csvEscape(value: string) {
  // A leading =, +, -, @, tab or carriage return can run as a formula when the file is opened in
  // a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export type TesterFeedbackExportOptions = { withoutContact?: boolean };

function columnsFor(options: TesterFeedbackExportOptions) {
  return options.withoutContact ? answerColumns : [...contactColumns, ...answerColumns];
}

/**
 * All testers' feedback as one CSV, a column per question. withoutContact leaves out names and
 * emails, for a copy that goes to an AI tool.
 */
export function testerFeedbackCsv(rows: readonly TesterFeedbackExportRow[], options: TesterFeedbackExportOptions = {}) {
  const columns = columnsFor(options);
  const lines = [columns.map((column) => csvEscape(column.label)).join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvEscape(cell(row, column.key))).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** The same rows as JSON, keyed by question wording. */
export function testerFeedbackJson(rows: readonly TesterFeedbackExportRow[], options: TesterFeedbackExportOptions = {}) {
  const columns = columnsFor(options);
  return JSON.stringify(
    rows.map((row) => Object.fromEntries(columns.map((column) => [column.label, cell(row, column.key)]))),
    null,
    2
  );
}

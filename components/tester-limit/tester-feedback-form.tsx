"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { PrimaryButton } from "@/components/ui";
import {
  TESTER_FEEDBACK_QUESTIONS,
  TESTER_FINAL_NOTE_LABEL,
  TESTER_TEXT_ANSWER_MAX,
  type TesterFeedbackAnswers,
  type TesterRatingQuestion
} from "@/lib/tester-limit/questions";

type Outcome = { kind: "saved" | "error"; text: string } | null;

async function send(body: unknown): Promise<string | null> {
  try {
    const response = await fetch("/api/tester-feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store"
    });
    if (response.ok) return null;
    const json: unknown = await response.json().catch(() => null);
    const error = json && typeof json === "object" && "error" in json && typeof json.error === "string" ? json.error : null;
    return error ?? "Your answers weren't saved. Try again.";
  } catch {
    return "Your answers weren't confirmed as saved. Check your connection and try again.";
  }
}

function RatingField({ question, value }: { question: TesterRatingQuestion; value: number | undefined }) {
  const options = Array.from({ length: question.max - question.min + 1 }, (_, index) => question.min + index);
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{question.label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs product-themed-muted">{question.minLabel}</span>
        {options.map((option) => (
          <label key={option} className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 text-sm">
            <input type="radio" name={question.id} value={option} defaultChecked={value === option} required />
            {option}
          </label>
        ))}
        <span className="text-xs product-themed-muted">{question.maxLabel}</span>
      </div>
    </fieldset>
  );
}

/** The tester feedback form, and for a finished tester the optional final note. */
export function TesterFeedbackForm({
  initialAnswers,
  submitted,
  showFinalNote,
  initialFinalNote
}: {
  initialAnswers: TesterFeedbackAnswers | null;
  submitted: boolean;
  showFinalNote: boolean;
  initialFinalNote: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<"feedback" | "final_note" | null>(null);
  const [feedbackOutcome, setFeedbackOutcome] = useState<Outcome>(null);
  const [noteOutcome, setNoteOutcome] = useState<Outcome>(null);

  async function submitFeedback(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    const answers: Record<string, number | string> = {};
    for (const question of TESTER_FEEDBACK_QUESTIONS) {
      const value = formData.get(question.id);
      if (typeof value !== "string" || !value.trim()) continue;
      answers[question.id] = question.kind === "rating" ? Number(value) : value.trim();
    }
    setPending("feedback");
    setFeedbackOutcome(null);
    const error = await send({ form: "feedback", answers });
    setPending(null);
    setFeedbackOutcome(error ? { kind: "error", text: error } : { kind: "saved", text: "Thank you! Your answers are saved." });
    if (!error) router.refresh();
  }

  async function submitFinalNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const value = new FormData(event.currentTarget).get("finalNote");
    const finalNote = typeof value === "string" ? value.trim() : "";
    if (!finalNote) {
      setNoteOutcome({ kind: "error", text: "Write a note first, or leave this one blank." });
      return;
    }
    setPending("final_note");
    setNoteOutcome(null);
    const error = await send({ form: "final_note", finalNote });
    setPending(null);
    setNoteOutcome(error ? { kind: "error", text: error } : { kind: "saved", text: "Thank you! Your note is saved." });
    if (!error) router.refresh();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submitFeedback} className="product-form space-y-5" data-tester-feedback-form>
        {TESTER_FEEDBACK_QUESTIONS.map((question) => question.kind === "rating" ? (
          <RatingField
            key={question.id}
            question={question}
            value={typeof initialAnswers?.[question.id] === "number" ? initialAnswers[question.id] as number : undefined}
          />
        ) : (
          <label key={question.id} className="block text-sm font-medium">
            {question.label} <span className="product-themed-muted">(optional)</span>
            <textarea
              name={question.id}
              rows={3}
              maxLength={TESTER_TEXT_ANSWER_MAX}
              defaultValue={typeof initialAnswers?.[question.id] === "string" ? initialAnswers[question.id] as string : ""}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" tone="branded" disabled={pending !== null}>
            {pending === "feedback" ? "Saving…" : submitted ? "Update my answers" : "Send my answers"}
          </PrimaryButton>
          {feedbackOutcome?.kind === "saved" && !showFinalNote ? (
            <Link href="/jobs" className="job-inline-link">Back to Jobs</Link>
          ) : null}
        </div>
        {feedbackOutcome ? (
          <p role="status" className={`job-message ${feedbackOutcome.kind === "saved" ? "job-message-success" : "job-message-error"}`}>
            {feedbackOutcome.text}
          </p>
        ) : null}
      </form>

      {showFinalNote ? (
        <form onSubmit={submitFinalNote} className="product-form space-y-3" data-tester-final-note-form>
          <label className="block text-sm font-medium">
            {TESTER_FINAL_NOTE_LABEL} <span className="product-themed-muted">(optional)</span>
            <textarea
              name="finalNote"
              rows={4}
              maxLength={TESTER_TEXT_ANSWER_MAX}
              defaultValue={initialFinalNote ?? ""}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <PrimaryButton type="submit" tone="branded" disabled={pending !== null}>
            {pending === "final_note" ? "Saving…" : "Send my note"}
          </PrimaryButton>
          {noteOutcome ? (
            <p role="status" className={`job-message ${noteOutcome.kind === "saved" ? "job-message-success" : "job-message-error"}`}>
              {noteOutcome.text}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

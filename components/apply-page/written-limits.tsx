import type { WrittenLimitLine } from "@/lib/apply-page/load-written-limits";

function amount(limit: { characters: number | null; words: number | null }) {
  return [
    limit.words === null ? null : `${limit.words.toLocaleString("en-US")} words`,
    limit.characters === null ? null : `${limit.characters.toLocaleString("en-US")} characters`
  ].filter(Boolean).join(" and ");
}

function lineText({ question, limit, answer }: WrittenLimitLine) {
  const takes = `“${question}” takes up to ${amount(limit)}.`;
  if (answer === null) return `${takes} It was left for you.`;
  if (answer === "KEPT") return `${takes} It already had an answer, so nothing was changed.`;
  const { characters, words } = answer;
  const uses = limit.characters !== null && limit.words !== null
    ? amount(answer)
    : (limit.words === null ? characters : words).toLocaleString("en-US");
  const tooLong = (limit.characters !== null && characters > limit.characters) || (limit.words !== null && words > limit.words);
  return `${takes} Your answer uses ${uses}${tooLong ? ", so shorten it before you submit" : ""}.`;
}

/** Step 5, after a fill: the form's written questions that have a length limit, and how each answer fits. */
export function WrittenLimitsList({ lines }: { lines: readonly WrittenLimitLine[] }) {
  if (!lines.length) return null;
  return (
    <div className="space-y-3" data-written-limits>
      <p className="job-card-copy">These questions have a length limit. Apply Pilot keeps whole sentences and never cuts one.</p>
      <ul className="job-plain-list">
        {lines.map((line) => <li key={line.key}>{lineText(line)}</li>)}
      </ul>
    </div>
  );
}

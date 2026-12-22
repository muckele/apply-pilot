# Saved answers: explain an experience once, reuse it on later jobs

**Status:** built on `feature/saved-answers`, waiting for the owner's go (2026-12-21). Decision D041.

**Why.** The owner, 2026-12-21: "if you don't save those answers... it's not going to know from a
previous application that, hey, I do have this experience." Today a line typed in step 2 of the Apply
page ("Your experience") belongs to one job, so the next job asks again.

## What already exists, and what we build on

| Already there | Used for |
|---|---|
| Answer Vault (`ApplicationAnswer`, Settings → Application answers): view, add, edit, pause, delete, export, account deletion | The store. No second table or page. |
| Step 2: one box per requirement the résumé doesn't show, truth tick, 200-character limit | Where the user explains, and where saved answers come back. |
| Evidence snapshot: owner-attested lines are facts the score, résumé, cover letter and written form answers may cite, checked word by word | How a saved answer becomes an allowed fact. Unchanged. |
| Match result: each gap carries `missingKeywords`, quoted from the posting | The skill tags. |
| Written form answers: drafted only from cited facts, cut to a field's `maxLength` by whole sentences, marked "Written by Apply Pilot — check it" | How saved answers reach an employer's form. |

Other tools (Simplify, LinkedIn, Teal, Huntr, Jobright, JobCopilot, LazyApply, Rezi) reuse answers only
by question wording, or not at all. None documents tagging by skill.

## Approaches

1. **Reuse the vault, add one `skills` column (chosen).** View, edit, delete, export and account
   deletion already work. One additive migration.
2. A new `SavedSkillAnswer` or `CareerFact` table. Cleaner on paper, but it needs its own page,
   export and deletion, and leaves two places that hold "my answers".
3. No storage: read lines from the user's other jobs. No migration, but the user could not see, edit
   or delete them in one place, and a deleted line would come back.

## Rules

### Saving
- When step 2 is saved, each **new or changed line the user typed** is also kept as a vault row:
  category `EXPERIENCE`, question = the requirement (at most 300 characters), answer = the line.
  It happens in the same transaction as the job's review, so both are kept or neither is.
- **Tags.** The gap's `missingKeywords` plus known product names in the requirement, as whole words.
  Only the ones the line itself names. If it names none and the gap has exactly one keyword, that one.
  Otherwise no tag, and the answer comes back only for the same requirement. (A line about Salesforce must not come back as
  HubSpot experience because one posting listed both.)
- **Never kept:** a line that says the user lacks the skill; anything about eligibility, pay, health,
  place or other personal matters (the existing screens decide, plus a few more words); a line picked
  from the résumé; and a line that means nothing without its question ("Yes", "5 years"), a plan, or
  someone else's work, by the rule the documents already use for what may be shown (`worthShowing`).
- **No duplicates, nothing lost.** The same answer again only adds tags. The same requirement with
  different words updates that answer, unless the new line is just a shortened form of it. A changed
  line updates the saved answer it came from on the same job. On another job it does so only for the same
  requirement. Whenever something else is typed over a saved answer, step 2 shows what the saved answer
  says, with a link, because not every line changes it. A masked or
  non-experience row is never touched. A paused one is replaced, and used again, only by a new answer
  to the same requirement.
- Removing a line from one job doesn't delete the saved answer. Settings does.

### Reusing in step 2
- A saved answer fits a requirement if it was given for the **same requirement**, or one of its
  **tags** is a whole word in the gap's keywords or text. A tag with a capital letter must match with
  its capitals in the text ("Excel" is not "excel at"). "Java" is not "JavaScript"; "C" is not "C++".
- Only active, unmasked `EXPERIENCE` rows. One answer per requirement and one requirement per answer.
  Best first: same requirement, then an answer that names the skill, then most tags matched, then most
  recent.
- On a job with no saved review, the box is **filled in**, marked "From your saved answers". No new
  truth tick is needed while it is unchanged, whole, and either given for the same requirement or naming
  the skill itself; otherwise, and for a product named like an ordinary word ("Access", "Make"), the
  tick is asked for. Coming back to the tab reads the saved answers
  again, so one changed or deleted in Settings isn't used. The user can edit or clear it, and a cleared box stays
  clear. On a job already reviewed, it is offered with a button, so a finished step isn't reopened.
- From there it is an ordinary owner-attested line. The snapshot, its hashes, the score, the
  documents and every truth check are unchanged.

### Limits
- The step-2 box still says 200 characters. A longer saved answer is fitted by **whole sentences,
  never cut inside one**, and the user is told. If no whole sentence fits, it is offered, not filled.
- Employer fields: a limit stated in the question or its help text ("200 characters or less", "100
  words max") now counts, as `maxLength` already does; the smallest wins. Under 100 characters or 10
  words the wording must be plain ("max 5 words"), because "ad copy limited to 30 characters" is
  about something else. After a fill, step 5 of the
  Apply page lists each written question that has a limit, the limit, and whether the answer fits or
  the question was left for the user.

### Reusing in form answers
- A written question that names a saved skill gets that saved answer as a fact, even when the job
  posting never listed the skill. The answer has to name the skill too, not only carry its tag. It goes through the same drafter, citation and truth checks.
- Only matching answers are sent, only on the Apply press that already asks for AI drafting, and the
  text beside that button says so. Answers about work authorization, pay, health, race, gender,
  disability or veteran status are still never sent.

### The user stays in charge
- Settings shows each answer's skills and lets the user edit them. Editing or deleting an answer
  doesn't change applications already prepared; the page says so.

## Not in this change
- The extension's side panel doesn't show limits (that needs a store release; PR 156 is pending).
- Lines typed on jobs before this change are not copied in.
- No AI matching of skills ("CRM" is not matched to "Salesforce"). The user can add tags.

## Shipping order
The migration `20261221180000_saved_answer_skills` only adds a column with a default, so the running
app is unaffected. It must reach production **before** the merge, because the new code reads the column.

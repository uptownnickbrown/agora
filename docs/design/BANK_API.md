# BANK_API: feedback on the wrong option a student picked (`why_wrong`)

Owner: bank (stage 4, section H). No new route, no migration. One new field on
an existing response. Captured live from a dev server on :8047 (no API key,
world seeded with `seed_midcourse.py --suffix bank --days 0`).

## What changed

`POST /worlds/{wid}/tutor/check` (body unchanged: `{"question_id", "answer": "<displayed position>"}`)
now returns one extra key on every multiple-choice result:

| key | type | meaning |
|---|---|---|
| `why_wrong` | `string \| null` | One or two sentences about THIS student's mistake: the misunderstanding behind the option they tapped, why it tempts, and the idea that fixes it. It never states the right option. `null` when they were right, on free-text items it is absent, and on a generated item whose model gave no note it is `null`. |

`feedback` keeps its old meaning (a complete paragraph that reads well alone) and, on a
wrong answer with a note, now LEADS with it:

`"Not quite. <why_wrong> The answer: \"<right option>\". <general explanation>"`

Every other key is unchanged (`correct`, `score`, `feedback`, `effort_gained`, `counted`,
`not_counted_reason`, `correct_choice`, `correct_pos`, `choice_ids`, `class_split`).
`GET /tutor/check` is unchanged: nothing about notes rides with the question.

Frontend: if you want the note styled on its own, render `why_wrong` and then the rest.
The cheap way to do that without duplicating text: when `why_wrong` is a string,
`feedback.startsWith("Not quite. " + why_wrong)` holds, so strip that prefix for the
second block. Or keep showing `feedback` alone; it already carries the note first.

## Live capture (wrong, then right, on w1-opp-2)

```json
{
 "wrong": {
  "correct": false, "score": 0,
  "feedback": "Not quite. A rising price is good news, but yesterday's price is not what you are choosing between. Set today's catch beside whatever else that effort could earn you today. The answer: \"When the catch beats that effort's best other use\". Compare the next cast with the best other use of that effort: if the catch is worth more, cast; if not, do the other thing. \"Worth more than nothing\" tempts because any catch feels like a gain, but the effort had another use and the catch has to beat it.",
  "effort_gained": 0, "counted": true,
  "correct_choice": 1, "correct_pos": 1, "choice_ids": [0, 1, 2, 3],
  "why_wrong": "A rising price is good news, but yesterday's price is not what you are choosing between. Set today's catch beside whatever else that effort could earn you today.",
  "class_split": null
 },
 "right": {
  "correct": true, "score": 100,
  "feedback": "Precisely so. Compare the next cast with the best other use of that effort: ...",
  "effort_gained": 0, "counted": false, "not_counted_reason": "same_day",
  "correct_choice": 1, "correct_pos": 1, "choice_ids": [0, 1, 2, 3],
  "why_wrong": null
 }
}
```

The full capture had three wrong taps on w1-marg-4, each with its own note.

## Content and keys (backend)

- `app/pedagogy/bank_explanations.py`: `WRONG: dict[str, dict[int, str]]`, keyed by item id
  and the option's AUTHORED index (its position as written in `bank.py`), one entry per wrong
  option, none for the right one. 148 items x 3 = 444 notes. Neither the load-time rotation
  nor the per-student shuffle changes which note a student gets (`tutor._why_wrong(q, bank_idx)`
  maps through `q.authored_index`).
- Adding a bank MCQ: add its `EXPLANATIONS` entry AND a `WRONG` entry with three notes;
  `tests/test_bank_quality.py` fails otherwise.

## Generated questions

- `GENERATE_SYSTEM` asks for `"why_wrong": ["...", "...", "", "..."]`, aligned with `choices`,
  `""` for the correct one.
- `_parse_why_wrong` accepts a list or an index-keyed object, trims each note to 320 chars,
  blanks the correct one, and turns anything missing or misshapen into all blanks (the question
  is never rejected for it).
- Stored without a schema change: `GeneratedQuestion.explanation` holds the plain sentence when
  there are no notes (as every older row does), or `{"why": "...", "why_wrong": [...]}` in stored
  choice order. `_unpack_notes` reads both. It is the only reader of that column.
- No key / budget spent: nothing is generated, bank items serve, and `why_wrong` still comes
  from `WRONG` (tested).

## Same shape elsewhere (rushdepth, followups)

Anything that grades a pick among options and explains it should use the same field:
`why_wrong: string | null` on the result, plain sentences about the option picked, `null` when
right, and the main feedback text leading with it.

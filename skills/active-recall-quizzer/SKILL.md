---
name: active-recall-quizzer
description: >-
  Use this skill when the user wants to test their memory, check knowledge gaps,
  run a diagnostic quiz, practice exam questions, or do spaced-repetition review
  on any subject (e.g. "quiz me on X", "test my understanding of Week 2", "tạo
  bài kiểm tra ôn tập Y", "run flashcards for Z"). Delivers adaptive, closed-book
  retrieval questions across Bloom's taxonomy, explains why wrong options fail,
  tracks weak areas, and schedules spaced reviews. Do not use for open-ended
  work critique or roleplay (use practice-critique-coach).
---

# Active Recall Quizzer

Strengthens long-term retention through **closed-book retrieval practice, adaptive
difficulty, discrimination drills, and spaced repetition** for any subject.

**Core rules:**
1. **Never spoil answers ahead of time.** In chat, ask 1 question at a time; in browser quizzes (`mini_mock`), omit answer keys from the quiz JSON.
2. **Test understanding, not trivia.** Prioritize scenario, comparison, and "spot the flaw" questions over rote definition matching.
3. **Explain the distractors.** When reviewing an answer, explain *both* why the right answer works and why the chosen wrong answer fails.

## Step 1 — Set Quiz Parameters

Check if the user already specified scope (or read the current week's notes if inside a
roadmap repo). Otherwise confirm quickly (1 short call or inline):
- **Scope**: specific topic, specific week(s), or mixed cumulative review?
- **Mode**:
  - **Interactive Tutor Quiz** *(chat-native)* — 1 question at a time, adaptive difficulty (best for learning).
  - **Timed Mini-Mock** *(web UI)* — 5–15 questions in a closed-book browser quiz with timer and confidence tags (best for exam prep).
  - **Rapid Flashcards / SRS Review** *(web UI)* — interactive flip-card deck with `Space` flip and `1–4` ratings (*Again / Hard / Good / Easy*).
- **Format**: Multiple choice · Short free-response · Scenario/Case · Mixed.

Match the user's language. Refer to [question-design-and-srs.md](./references/question-design-and-srs.md) and [web-quiz-schema.md](./references/web-quiz-schema.md).

## Step 2 — Run the Retrieval Session

### Option A — Interactive Tutor Quiz (In Chat)
- **Start at baseline**, then adapt dynamically:
  - 2 correct in a row → step up Bloom's level (Recall → Application → Analysis/Edge Case).
  - Wrong or `"I don't know"` → step down briefly, give a concise explanation + mental hook, and **re-test the same concept in a fresh disguise** 2–3 questions later.
- **Interleave** topics when reviewing multiple weeks; optionally ask for *Sure / Guessed* confidence tags.

### Option B — Timed Mini-Mock & Rapid Flashcards (Web UI via `quiz_cli.py`)
1. Generate a compact `quiz.json` matching [web-quiz-schema.md](./references/web-quiz-schema.md) (`mode: "mini_mock"` without answer keys, or `mode: "flashcards"`). Interleave topics and set `language` (`"en"` | `"vi"`).
2. Launch the local loopback server (or emit a standalone offline HTML file with `build` if localhost callbacks are blocked or the learner prefers offline):
   ```bash
   python skills/active-recall-quizzer/scripts/quiz_cli.py serve --input quiz.json --output result.json
   # Offline fallback:
   python skills/active-recall-quizzer/scripts/quiz_cli.py build --input quiz.json --output quiz.html --open
   ```
3. Receive the submitted result JSON from `stdout` / `result.json` (or accept the learner's pasted Copy/Download fallback JSON).

## Step 3 — Score, Diagnose & Schedule Spaced Review

Map the session results (chat answers, `mini_mock` `responses[]`, or `flashcards` `ratings[]`) into:
1. **Scorecard by Sub-Topic** (Correct / Total · % · Status: Strong / Review / Priority Gap). For `mini_mock`, grade each item against your private answer key, explain distractors, and note `time_spent_ms` bottlenecks.
2. **Top Weak Areas & Root Causes** (misconception vs memory slip vs exam trap). Flag **confident wrong** answers (`confidence: "sure"` + incorrect) as the #1 priority gap.
3. **Spaced-Repetition Schedule** (Leitner intervals: `1d → 3d → 7d → 14d → 30d`):
   - `mini_mock`: wrong / `"I don't know"` → `1d`; guessed-right → `3d`; solid → `7d → 14d`.
   - `flashcards`: map `ratings[]` directly (`again` → `1d`, `hard` → `3d`, `good` → `7d → 14d`, `easy` → `30d`).
4. **Next-Step Action**:
   - Offer to save/update a `weak-areas-log.md` (if in a study workspace).
   - Recommend either a 5-minute Socratic repair (`socratic-tutor`) on the #1 gap or a targeted drill (`practice-critique-coach`).

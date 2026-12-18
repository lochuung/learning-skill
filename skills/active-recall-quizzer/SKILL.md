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

### Option B — Timed Mini-Mock & Rapid Flashcards (Web UI via `quiz_cli`)
1. Write a compact `quiz.json` matching [web-quiz-schema.md](./references/web-quiz-schema.md) into the **Agent scratch or OS temp directory** (never into the learner's study repo). Set `mode: "mini_mock"` (omitting answer keys) or `mode: "flashcards"`, interleave topics, and set `language` (`"en"` | `"vi"`).
2. Resolve `<skill-dir>` from this `SKILL.md`'s installed directory (e.g., `.agents/skills/active-recall-quizzer`) and invoke whichever runtime is available (`node` or `python3`/`python`):
   - **Sandbox check upfront:** If running in a localhost-isolated sandbox (common on Windows) where the host browser cannot reach `127.0.0.1` inside the sandbox, either request unsandboxed execution specifically for `serve` (binds `127.0.0.1` only) or run `build` inside the sandbox for offline handoff:
   ```bash
   node <skill-dir>/scripts/quiz_cli.mjs serve --input <tmp>/quiz.json --output <tmp>/result.json
   # Python equivalent: python3 <skill-dir>/scripts/quiz_cli.py serve --input <tmp>/quiz.json --output <tmp>/result.json
   # Offline / sandbox-safe fallback:
   node <skill-dir>/scripts/quiz_cli.mjs build --input <tmp>/quiz.json --output <tmp>/quiz.html --open
   ```
3. Receive submitted JSON from `stdout` / `<tmp>/result.json` (or the learner's pasted Copy / `quiz-result-<session_id>.json` fallback).

## Step 3 — Score, Diagnose & Schedule Spaced Review

Map the session results (chat answers, `mini_mock` `responses[]`, or `flashcards` `ratings[]`) into:
1. **Scorecard by Sub-Topic** (Correct / Total · % · Status: Strong / Review / Priority Gap). Note `time_spent_ms` bottlenecks.
2. **Question-Anchored Error Analysis:** For *every* wrong, `"I don't know"`, or `guessed`-right `mini_mock` item, explicitly show:
   - **Question ID & Prompt** (+ Topic) — quote or cleanly restate the question stem so the learner knows exactly which question is being reviewed
   - **Your Answer** (+ Confidence tag) vs. **Correct Answer**
   - **Why It Works & Why Distractors Fail** (diagnose misconception vs. memory slip vs. exam trap; flag `confidence: "sure"` + incorrect as #1 priority gap)
3. **Spaced-Repetition Schedule** (Leitner intervals: `1d → 3d → 7d → 14d → 30d`):
   - `mini_mock`: wrong / `"I don't know"` → `1d`; guessed-right → `3d`; solid → `7d → 14d`.
   - `flashcards`: map `ratings[]` directly (`again` → `1d`, `hard` → `3d`, `good` → `7d → 14d`, `easy` → `30d`).
4. **Next-Step Action**:
   - Offer to save/update `weak-areas-log.md` in the study workspace (keep transient `quiz.json`/`result.json` out of the repo).
   - Recommend either a 5-minute Socratic repair (`socratic-tutor`) on the #1 gap or a targeted drill (`practice-critique-coach`).

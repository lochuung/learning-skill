# Web Quiz JSON Schema & CLI Reference

Reference contract for the zero-dependency web quiz UI (`assets/quiz-template.html`) and local CLIs (`scripts/quiz_cli.mjs` for Node.js 18+ and `scripts/quiz_cli.py` for Python 3) used by `active-recall-quizzer` for **Timed Mini-Mock** (`mini_mock`) and **Rapid Flashcards / SRS** (`flashcards`).

---

## 1. Input JSON Schema (`quiz.json`)

### Common Fields

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `session_id` | `string` | No | Unique session identifier. Auto-generated (`sess-<hex>`) if omitted. |
| `title` | `string` | Yes | Non-empty quiz or deck title shown in the browser header. |
| `mode` | `"mini_mock"` \| `"flashcards"` | Yes | Selects the web UI mode and item array key. |
| `language` | `"en"` \| `"vi"` | No | Controls built-in UI labels. Defaults to `"en"`. |
| `time_limit_seconds` | `integer` (> 0) | No | **`mini_mock` only.** Renders a countdown timer and auto-submits at `0`. Omit for elapsed timer. Rejected in `flashcards` mode. |

### `mini_mock` Mode (`questions[]`)

> **Closed-book rule:** Never include answer keys, explanations, or correct-option flags in `mini_mock` input JSON. Grading and distractor explanations stay with the AI Agent after submission.

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `questions` | `array<object>` | Yes | Non-empty array of question objects. |
| `questions[].id` | `string` | Yes | Unique non-empty identifier within `questions[]`. |
| `questions[].type` | `"mcq"` \| `"short_answer"` \| `"scenario"` | Yes | Question format rendered by the UI. |
| `questions[].topic` | `string` | No | Sub-topic badge shown above the question prompt. |
| `questions[].prompt` | `string` | Yes | Non-empty question prompt text. |
| `questions[].options` | `array<string>` | If `mcq` | Required for `"mcq"`: at least 2 non-empty option strings. Omit for `"short_answer"` / `"scenario"`. |
| `questions[].allow_idk` | `boolean` | No | When `true` on `"mcq"`, appends `"I don't know / Chưa chắc"` as the final option. Defaults to `false`. |
| `questions[].allow_confidence` | `boolean` | No | Shows the `Sure` / `Guessed` toggle for the question. Defaults to `true`. |

**Example `mini_mock` input:**

```json
{
  "session_id": "w2-mock-01",
  "title": "Week 2 — HTTP Caching & Indexing Mini-Mock",
  "mode": "mini_mock",
  "language": "en",
  "time_limit_seconds": 600,
  "questions": [
    {
      "id": "q1",
      "type": "mcq",
      "topic": "HTTP Caching",
      "prompt": "Which response header tells shared proxies not to serve a cached copy without revalidation?",
      "options": [
        "Cache-Control: no-cache",
        "Cache-Control: immutable",
        "Expires: -1",
        "ETag: strong"
      ],
      "allow_idk": true,
      "allow_confidence": true
    },
    {
      "id": "q2",
      "type": "short_answer",
      "topic": "B-Tree Indexes",
      "prompt": "Why does a composite index on (a, b) fail to speed up a query filtering only on b?",
      "allow_confidence": true
    },
    {
      "id": "q3",
      "type": "scenario",
      "topic": "Query Optimization",
      "prompt": "Latency spiked after adding 5 indexes to an append-heavy events table. Diagnose the trade-off and recommend a fix.",
      "allow_confidence": true
    }
  ]
}
```

### `flashcards` Mode (`cards[]`)

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `cards` | `array<object>` | Yes | Non-empty array of flashcard objects. |
| `cards[].id` | `string` | Yes | Unique non-empty identifier within `cards[]`. |
| `cards[].topic` | `string` | No | Sub-topic badge shown on the card. |
| `cards[].front` | `string` | Yes | Non-empty retrieval prompt shown before flipping. |
| `cards[].back` | `string` | Yes | Non-empty answer / explanation revealed after flipping. |
| `cards[].hint` | `string` | No | Optional toggleable cue shown on the front side before flipping. |

**Example `flashcards` input:**

```json
{
  "session_id": "w2-srs-01",
  "title": "Week 2 — Rapid Recall Deck",
  "mode": "flashcards",
  "language": "en",
  "cards": [
    {
      "id": "c1",
      "topic": "HTTP Caching",
      "front": "Difference between Cache-Control: no-cache and no-store?",
      "hint": "One forbids storing; one requires revalidation.",
      "back": "no-store forbids caching altogether; no-cache allows storing but requires origin revalidation before reuse."
    }
  ]
}
```

---

## 2. Output Result JSON Schema (`result.json` / `stdout`)

Both `serve` (via `POST /submit` → `stdout` / `--output`) and the browser Copy/Download fallback emit the same result structure:

### Common Fields

| Field | Type | Description |
| :--- | :--- | :--- |
| `session_id` | `string` | Matches the input `session_id` (or generated ID). |
| `mode` | `"mini_mock"` \| `"flashcards"` | Session mode. |
| `submitted_at` | `string` | ISO-8601 UTC timestamp (e.g., `"2026-03-01T10:15:30.123Z"`). |
| `total_time_ms` | `integer` (≥ 0) | Total elapsed session time in milliseconds. |

### `mini_mock` Output (`responses[]`)

| Field | Type | Description |
| :--- | :--- | :--- |
| `responses` | `array<object>` | One entry per question, in question order. |
| `responses[].id` | `string` | Question `id`. |
| `responses[].prompt` | `string` | Question prompt text from input JSON (so post-quiz reviews can quote the exact stem). |
| `responses[].topic` | `string` | Optional sub-topic label from input JSON (omitted when unset). |
| `responses[].answer` | `string` \| `null` | Selected option text (including `"I don't know / Chưa chắc"` if chosen), typed response text, or `null` if unanswered. |
| `responses[].confidence` | `"sure"` \| `"guessed"` \| `null` | Confidence tag, or `null` when unselected or `allow_confidence: false`. |
| `responses[].time_spent_ms` | `integer` (≥ 0) | Accumulated active (unpaused) time spent on this question in milliseconds. |

```json
{
  "session_id": "w2-mock-01",
  "mode": "mini_mock",
  "submitted_at": "2026-03-01T10:15:30.123Z",
  "total_time_ms": 142500,
  "responses": [
    {
      "id": "q1",
      "prompt": "Which response header tells shared proxies not to serve a cached copy without revalidation?",
      "topic": "HTTP Caching",
      "answer": "Cache-Control: no-cache",
      "confidence": "sure",
      "time_spent_ms": 28400
    }
  ]
}
```

### `flashcards` Output (`ratings[]`)

| Field | Type | Description |
| :--- | :--- | :--- |
| `ratings` | `array<object>` | One entry per card, in card order. |
| `ratings[].id` | `string` | Card `id`. |
| `ratings[].front` | `string` | Card front prompt from input JSON. |
| `ratings[].topic` | `string` | Optional sub-topic label from input JSON (omitted when unset). |
| `ratings[].rating` | `"again"` \| `"hard"` \| `"good"` \| `"easy"` | Learner self-rating used for Leitner scheduling (`1d`, `3d`, `7d → 14d`, `30d`). |
| `ratings[].time_spent_ms` | `integer` (≥ 0) | Accumulated active (unpaused) time spent on this card in milliseconds. |

```json
{
  "session_id": "w2-srs-01",
  "mode": "flashcards",
  "submitted_at": "2026-03-01T10:18:05.000Z",
  "total_time_ms": 19200,
  "ratings": [
    {
      "id": "c1",
      "front": "Difference between Cache-Control: no-cache and no-store?",
      "topic": "HTTP Caching",
      "rating": "good",
      "time_spent_ms": 19200
    }
  ]
}
```

---

## 3. CLI Usage (`<skill-dir>/scripts/quiz_cli.mjs` or `quiz_cli.py`)

Both CLIs share identical flags, validation, and exit codes with zero external dependencies:
- **Node.js (18+):** `node <skill-dir>/scripts/quiz_cli.mjs ...` (built-in modules only; zero `npm` packages).
- **Python 3:** `python3 <skill-dir>/scripts/quiz_cli.py ...` or `python <skill-dir>/scripts/quiz_cli.py ...` (stdlib only; zero `pip` packages).

### Path & Temp File Hygiene

- **Resolve `<skill-dir>` dynamically** from the directory where this skill is installed (for example `.agents/skills/active-recall-quizzer` or `~/.gemini/config/skills/active-recall-quizzer`), rather than assuming a repo-local `skills/active-recall-quizzer/` path.
- **Keep the learner's study repo clean:** write transient `quiz.json`, `result.json`, and `quiz.html` files to the Agent scratch directory or OS temp directory (e.g., `$TMPDIR/active-recall-quizzer/` or `%TEMP%\active-recall-quizzer\`).

### `serve` — Live Loopback Callback (Primary)

```bash
node <skill-dir>/scripts/quiz_cli.mjs serve \
  --input <tmp>/quiz.json \
  [--output <tmp>/result.json] \
  [--port 0] \
  [--timeout 1800] \
  [--no-open]
# Equivalent Python 3 invocation:
python3 <skill-dir>/scripts/quiz_cli.py serve --input <tmp>/quiz.json [--output <tmp>/result.json]
```

- Validates `quiz.json` and binds strictly to `127.0.0.1` (ephemeral port when `--port 0`).
- Embeds a random per-session token; `POST /submit` must supply it via `X-Session-Token` (or body `token`), otherwise returns `403`.
- Writes server URL and diagnostics exclusively to `stderr`.
- On valid submission: optionally writes `--output`, flushes HTTP `200`, prints pure result JSON to `stdout`, and exits `0`.
- Exits `1` on invalid arguments/input schema, and `2` on `--timeout` expiry.

### `build` — Standalone Offline HTML

```bash
node <skill-dir>/scripts/quiz_cli.mjs build \
  --input <tmp>/quiz.json \
  --output <tmp>/quiz.html \
  [--open]
```

- Validates `quiz.json` and writes a self-contained static HTML file (`submitMode: "offline"`).
- Confirmed submission transitions directly to the **Copy Result JSON / Download `quiz-result-<session_id>.json`** panel without a running server.

### Sandbox, Autosave & Pause Guidance

- **Sandboxed agent terminals (Windows / network-isolated):** If the host browser cannot connect to `127.0.0.1:<port>` inside the Agent sandbox, decide upfront: either request unsandboxed execution (`BypassSandbox: true` / host approval) specifically for `serve`, or run `build` inside the sandbox to emit `<tmp>/quiz.html` for offline Copy/Download handoff.
- **Draft autosave & Pause/Resume:** Active progress is autosaved per `session_id` in browser `localStorage` (`active-recall-quizzer:draft:v1:<session_id>`), survives accidental reloads/timeouts, and clears only after confirmed `POST /submit` success. Clicking **Pause** freezes both session and per-item timers and hides the prompt until resumed.
- **Confirmation guard & fallback:** Manual submit opens a **Review & Confirm** modal (highlighting unanswered items) to prevent accidental one-shot exits. If `POST /submit` fails, the draft is preserved and the Fallback panel offers one-click compact **Copy Result JSON** and **Download `quiz-result-<session_id>.json`**.

#!/usr/bin/env node
/**
 * Standard-library unit tests for quiz_cli.mjs and quiz-template.html.
 * Run with: node --test skills/active-recall-quizzer/scripts/test_quiz_cli.mjs
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PLACEHOLDER,
  TEMPLATE_PATH,
  ValidationError,
  renderQuizHtml,
  validateQuizPayload,
} from "./quiz_cli.mjs";

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(SCRIPTS_DIR, "quiz_cli.mjs");

function sampleMiniMock() {
  return {
    session_id: "mock-test-1",
    title: "Sample Mini-Mock",
    mode: "mini_mock",
    language: "en",
    time_limit_seconds: 300,
    questions: [
      {
        id: "q1",
        type: "mcq",
        topic: "HTTP",
        prompt: "Which status code means Forbidden?",
        options: ["401", "403", "404"],
        allow_idk: true,
        allow_confidence: true,
      },
      {
        id: "q2",
        type: "short_answer",
        topic: "HTML",
        prompt: "Explain why </script> and <!-- must be escaped.",
      },
      {
        id: "q3",
        type: "scenario",
        prompt: "A sandboxed terminal blocks localhost callbacks. What happens?",
      },
    ],
  };
}

function sampleFlashcards() {
  return {
    title: "Sample Deck",
    mode: "flashcards",
    language: "vi",
    cards: [
      {
        id: "c1",
        topic: "SRS",
        front: "What is Leitner box 1 interval?",
        hint: "Shortest interval",
        back: "1 day",
      },
    ],
  };
}

function extractBootstrapJson(html) {
  const match = html.match(/<script id="quiz-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(match, "Could not locate #quiz-data script tag in rendered HTML.");
  return JSON.parse(match[1]);
}

function withTempDir(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quiz-cli-test-"));
  const cleanup = () => fs.rmSync(tmpDir, { recursive: true, force: true });
  try {
    const res = fn(tmpDir);
    if (res && typeof res.then === "function") {
      return res.finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test("validateQuizPayload normalizes defaults for mini_mock", () => {
  const norm = validateQuizPayload({
    title: "My Quiz",
    mode: "mini_mock",
    questions: [
      {
        id: "q1",
        type: "mcq",
        prompt: "Pick one",
        options: ["A", "B"],
      },
    ],
  });
  assert.ok(norm.session_id.startsWith("sess-"));
  assert.equal(norm.language, "en");
  assert.equal(norm.questions[0].allow_idk, false);
  assert.equal(norm.questions[0].allow_confidence, true);
});

test("validateQuizPayload normalizes flashcards", () => {
  const norm = validateQuizPayload(sampleFlashcards());
  assert.equal(norm.mode, "flashcards");
  assert.equal(norm.language, "vi");
  assert.equal(norm.cards.length, 1);
});

test("validateQuizPayload rejects invalid inputs", () => {
  const invalidCases = [
    [],
    { mode: "mini_mock", questions: [] },
    { title: "T", mode: "unknown" },
    {
      title: "T",
      mode: "mini_mock",
      language: "fr",
      questions: [{ id: "1", type: "short_answer", prompt: "p" }],
    },
    {
      title: "T",
      mode: "mini_mock",
      time_limit_seconds: true,
      questions: [{ id: "1", type: "short_answer", prompt: "p" }],
    },
    {
      title: "T",
      mode: "mini_mock",
      time_limit_seconds: 0,
      questions: [{ id: "1", type: "short_answer", prompt: "p" }],
    },
    {
      title: "T",
      mode: "flashcards",
      time_limit_seconds: 60,
      cards: [{ id: "c1", front: "f", back: "b" }],
    },
    {
      title: "T",
      mode: "mini_mock",
      questions: [{ id: "q1", type: "mcq", prompt: "p", options: ["only1"] }],
    },
    {
      title: "T",
      mode: "mini_mock",
      questions: [
        { id: "q1", type: "short_answer", prompt: "p1" },
        { id: "q1", type: "short_answer", prompt: "p2" },
      ],
    },
    {
      title: "T",
      mode: "flashcards",
      cards: [{ id: "c1", front: "f" }],
    },
  ];

  for (const invalidCase of invalidCases) {
    assert.throws(() => validateQuizPayload(invalidCase), ValidationError);
  }
});

test("template sanity checks, zero external assets, and valid inline JS syntax", () => {
  const html = fs.readFileSync(TEMPLATE_PATH, "utf8");
  assert.equal(html.split(PLACEHOLDER).length - 1, 1);
  assert.match(html, /beforeunload/);
  assert.match(html, /prefers-color-scheme/);
  assert.match(html, /localStorage/);
  assert.match(html, /isPaused/);
  assert.match(html, /confirmOpen/);
  assert.match(html, /quiz-result-/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=/i);

  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1, "Expected exactly one inline <script> block.");
  assert.doesNotThrow(() => new Function(scriptMatches[0][1]));
});

test("renderQuizHtml safely escapes script and comment tokens", () => {
  const quiz = sampleMiniMock();
  quiz.questions[1].prompt = "Avoid </script><script>alert(1)</script> and <!-- comment --> \u2028\u2029 end";
  const rendered = renderQuizHtml(validateQuizPayload(quiz), {
    submitMode: "offline",
    token: null,
  });

  const match = rendered.match(/<script id="quiz-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const rawEmbedded = match[1];
  assert.ok(!rawEmbedded.includes("</script>"));
  assert.ok(!rawEmbedded.includes("<!--"));
  assert.ok(!rawEmbedded.includes("-->"));
  assert.ok(!rawEmbedded.includes("\u2028"));
  assert.ok(!rawEmbedded.includes("\u2029"));

  const parsed = JSON.parse(rawEmbedded);
  assert.equal(
    parsed.quiz.questions[1].prompt,
    "Avoid </script><script>alert(1)</script> and <!-- comment --> \u2028\u2029 end"
  );
});

test("build subcommand writes standalone offline HTML", () => {
  withTempDir((tmpDir) => {
    const inPath = path.join(tmpDir, "quiz.json");
    const outPath = path.join(tmpDir, "quiz.html");
    fs.writeFileSync(inPath, JSON.stringify(sampleFlashcards()), "utf8");

    const proc = spawnSync(
      process.execPath,
      [CLI_PATH, "build", "--input", inPath, "--output", outPath],
      { encoding: "utf8" }
    );
    assert.equal(proc.status, 0, proc.stderr);
    assert.equal(proc.stdout.trim(), "");
    assert.ok(fs.existsSync(outPath));
    const html = fs.readFileSync(outPath, "utf8");
    assert.ok(!html.includes(PLACEHOLDER));
    const bootstrap = extractBootstrapJson(html);
    assert.equal(bootstrap.submitMode, "offline");
    assert.equal(bootstrap.token, null);
    assert.equal(bootstrap.quiz.mode, "flashcards");
  });
});

test("serve round-trip enforces session token, writes output, and exits 0", async () => {
  await withTempDir(async (tmpDir) => {
    const inPath = path.join(tmpDir, "quiz.json");
    const outPath = path.join(tmpDir, "result.json");
    fs.writeFileSync(inPath, JSON.stringify(sampleMiniMock()), "utf8");

    const child = spawn(
      process.execPath,
      [
        CLI_PATH,
        "serve",
        "--input",
        inPath,
        "--output",
        outPath,
        "--port",
        "0",
        "--timeout",
        "15",
        "--no-open",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    try {
      const stdoutChunks = [];
      const stderrChunks = [];
      child.stdout.on("data", (d) => stdoutChunks.push(d.toString("utf8")));

      const url = await new Promise((resolveUrl, rejectUrl) => {
        const timer = setTimeout(() => rejectUrl(new Error("Timed out waiting for server URL")), 5000);
        let acc = "";
        child.stderr.on("data", (d) => {
          const chunk = d.toString("utf8");
          stderrChunks.push(chunk);
          acc += chunk;
          const m = acc.match(/http:\/\/127\.0\.0\.1:\d+\//);
          if (m) {
            clearTimeout(timer);
            resolveUrl(m[0]);
          }
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          rejectUrl(new Error(`Server exited prematurely with code ${code}: ${acc}`));
        });
      });

      const pageRes = await fetch(url);
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();
      const bootstrap = extractBootstrapJson(html);
      const token = bootstrap.token;
      assert.equal(bootstrap.submitMode, "serve");
      assert.ok(typeof token === "string" && token.length >= 16);

      const healthRes = await fetch(url + "health");
      assert.equal(healthRes.status, 200);

      const payload = {
        session_id: "mock-test-1",
        mode: "mini_mock",
        submitted_at: "2026-12-19T12:00:00Z",
        total_time_ms: 12000,
        responses: [
          {
            id: "q1",
            prompt: "Which status code means Forbidden?",
            topic: "HTTP",
            answer: "403",
            confidence: "sure",
            time_spent_ms: 4000,
          },
        ],
      };

      // Missing token -> 403
      const missingRes = await fetch(url + "submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(missingRes.status, 403);

      // Invalid token -> 403
      const wrongRes = await fetch(url + "submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Session-Token": "wrong" },
        body: JSON.stringify(payload),
      });
      assert.equal(wrongRes.status, 403);

      // Valid token -> 200 and clean exit
      const exitPromise = new Promise((resolveExit) => {
        child.once("exit", (code) => resolveExit(code));
      });
      const okRes = await fetch(url + "submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Session-Token": token },
        body: JSON.stringify(payload),
      });
      assert.equal(okRes.status, 200);
      const okJson = await okRes.json();
      assert.deepEqual(okJson, { status: "ok" });

      const exitCode = await exitPromise;
      assert.equal(exitCode, 0, stderrChunks.join(""));
      const parsedStdout = JSON.parse(stdoutChunks.join(""));
      assert.deepEqual(parsedStdout, payload);
      assert.ok(fs.existsSync(outPath));
      assert.deepEqual(JSON.parse(fs.readFileSync(outPath, "utf8")), payload);
    } finally {
      if (child.exitCode === null) {
        child.kill();
      }
    }
  });
});

test("serve timeout exits with code 2 and writes diagnostic to stderr", () => {
  withTempDir((tmpDir) => {
    const inPath = path.join(tmpDir, "quiz.json");
    fs.writeFileSync(inPath, JSON.stringify(sampleFlashcards()), "utf8");

    const proc = spawnSync(
      process.execPath,
      [CLI_PATH, "serve", "--input", inPath, "--port", "0", "--timeout", "0.3", "--no-open"],
      { encoding: "utf8" }
    );
    assert.equal(proc.status, 2);
    assert.equal(proc.stdout.trim(), "");
    assert.match(proc.stderr, /Timed out/);
  });
});

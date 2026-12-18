#!/usr/bin/env python3
"""Standard-library unit tests for quiz_cli.py and quiz-template.html."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import quiz_cli  # noqa: E402


def sample_mini_mock() -> dict:
    return {
        "session_id": "mock-test-1",
        "title": "Sample Mini-Mock",
        "mode": "mini_mock",
        "language": "en",
        "time_limit_seconds": 300,
        "questions": [
            {
                "id": "q1",
                "type": "mcq",
                "topic": "HTTP",
                "prompt": "Which status code means Forbidden?",
                "options": ["401", "403", "404"],
                "allow_idk": True,
                "allow_confidence": True,
            },
            {
                "id": "q2",
                "type": "short_answer",
                "topic": "HTML",
                "prompt": "Explain why </script> and <!-- must be escaped.",
            },
            {
                "id": "q3",
                "type": "scenario",
                "prompt": "A sandboxed terminal blocks localhost callbacks. What happens?",
            },
        ],
    }


def sample_flashcards() -> dict:
    return {
        "title": "Sample Deck",
        "mode": "flashcards",
        "language": "vi",
        "cards": [
            {
                "id": "c1",
                "topic": "SRS",
                "front": "What is Leitner box 1 interval?",
                "hint": "Shortest interval",
                "back": "1 day",
            }
        ],
    }


def extract_bootstrap_json(html: str) -> dict:
    match = re.search(
        r'<script id="quiz-data" type="application/json">(.*?)</script>',
        html,
        re.DOTALL,
    )
    if not match:
        raise AssertionError("Could not locate #quiz-data script tag in rendered HTML.")
    return json.loads(match.group(1))


class TestValidation(unittest.TestCase):
    def test_valid_mini_mock_and_defaults(self) -> None:
        raw = {
            "title": "My Quiz",
            "mode": "mini_mock",
            "questions": [
                {
                    "id": "q1",
                    "type": "mcq",
                    "prompt": "Pick one",
                    "options": ["A", "B"],
                }
            ],
        }
        norm = quiz_cli.validate_quiz_payload(raw)
        self.assertTrue(norm["session_id"].startswith("sess-"))
        self.assertEqual(norm["language"], "en")
        self.assertFalse(norm["questions"][0]["allow_idk"])
        self.assertTrue(norm["questions"][0]["allow_confidence"])

    def test_valid_flashcards(self) -> None:
        norm = quiz_cli.validate_quiz_payload(sample_flashcards())
        self.assertEqual(norm["mode"], "flashcards")
        self.assertEqual(norm["language"], "vi")
        self.assertEqual(len(norm["cards"]), 1)

    def test_validation_errors(self) -> None:
        invalid_cases = [
            [],  # not a dict
            {"mode": "mini_mock", "questions": []},  # missing title
            {"title": "T", "mode": "unknown"},  # invalid mode
            {
                "title": "T",
                "mode": "mini_mock",
                "language": "fr",
                "questions": [{"id": "1", "type": "short_answer", "prompt": "p"}],
            },
            {
                "title": "T",
                "mode": "mini_mock",
                "time_limit_seconds": True,  # bool is not valid int
                "questions": [{"id": "1", "type": "short_answer", "prompt": "p"}],
            },
            {
                "title": "T",
                "mode": "mini_mock",
                "time_limit_seconds": 0,
                "questions": [{"id": "1", "type": "short_answer", "prompt": "p"}],
            },
            {
                "title": "T",
                "mode": "flashcards",
                "time_limit_seconds": 60,
                "cards": [{"id": "c1", "front": "f", "back": "b"}],
            },
            {
                "title": "T",
                "mode": "mini_mock",
                "questions": [
                    {"id": "q1", "type": "mcq", "prompt": "p", "options": ["only1"]}
                ],
            },
            {
                "title": "T",
                "mode": "mini_mock",
                "questions": [
                    {"id": "q1", "type": "short_answer", "prompt": "p1"},
                    {"id": "q1", "type": "short_answer", "prompt": "p2"},
                ],
            },
            {
                "title": "T",
                "mode": "flashcards",
                "cards": [{"id": "c1", "front": "f"}],  # missing back
            },
        ]
        for case in invalid_cases:
            with self.subTest(case=case):
                with self.assertRaises(quiz_cli.ValidationError):
                    quiz_cli.validate_quiz_payload(case)


class TestHtmlRenderingAndTemplate(unittest.TestCase):
    def test_template_sanities(self) -> None:
        html = quiz_cli.TEMPLATE_PATH.read_text(encoding="utf-8")
        self.assertEqual(html.count(quiz_cli.PLACEHOLDER), 1)
        self.assertIn("beforeunload", html)
        self.assertIn("prefers-color-scheme", html)
        self.assertIn("localStorage", html)
        self.assertIn("isPaused", html)
        self.assertIn("confirmOpen", html)
        self.assertIn("quiz-result-", html)
        self.assertNotRegex(html, r'<script[^>]+src=')
        self.assertNotRegex(html, r'<link[^>]+href=')

    def test_script_and_comment_escaping(self) -> None:
        quiz = sample_mini_mock()
        quiz["questions"][1]["prompt"] = "Avoid </script><script>alert(1)</script> and <!-- comment -->"
        rendered = quiz_cli.render_quiz_html(
            quiz_cli.validate_quiz_payload(quiz),
            submit_mode="offline",
            token=None,
        )
        script_match = re.search(
            r'<script id="quiz-data" type="application/json">(.*?)</script>',
            rendered,
            re.DOTALL,
        )
        self.assertIsNotNone(script_match)
        raw_embedded = script_match.group(1)
        self.assertNotIn("</script>", raw_embedded)
        self.assertNotIn("<!--", raw_embedded)
        self.assertNotIn("-->", raw_embedded)
        parsed = json.loads(raw_embedded)
        self.assertEqual(
            parsed["quiz"]["questions"][1]["prompt"],
            "Avoid </script><script>alert(1)</script> and <!-- comment -->",
        )


class TestCliCommands(unittest.TestCase):
    def test_build_subcommand(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            in_path = tmp_dir / "quiz.json"
            out_path = tmp_dir / "quiz.html"
            in_path.write_text(json.dumps(sample_flashcards()), encoding="utf-8")

            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "quiz_cli.py"),
                    "build",
                    "--input",
                    str(in_path),
                    "--output",
                    str(out_path),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            self.assertEqual(proc.stdout.strip(), "")
            self.assertTrue(out_path.is_file())
            html = out_path.read_text(encoding="utf-8")
            self.assertNotIn(quiz_cli.PLACEHOLDER, html)
            bootstrap = extract_bootstrap_json(html)
            self.assertEqual(bootstrap["submitMode"], "offline")
            self.assertIsNone(bootstrap["token"])
            self.assertEqual(bootstrap["quiz"]["mode"], "flashcards")

    def test_serve_round_trip_and_token_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            in_path = tmp_dir / "quiz.json"
            out_path = tmp_dir / "result.json"
            in_path.write_text(json.dumps(sample_mini_mock()), encoding="utf-8")

            proc = subprocess.Popen(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "quiz_cli.py"),
                    "serve",
                    "--input",
                    str(in_path),
                    "--output",
                    str(out_path),
                    "--port",
                    "0",
                    "--timeout",
                    "15",
                    "--no-open",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            try:
                assert proc.stderr is not None
                url = None
                for line in proc.stderr:
                    match = re.search(r"http://127\.0\.0\.1:\d+/", line)
                    if match:
                        url = match.group(0)
                        break
                self.assertIsNotNone(url, "Server did not report loopback URL on stderr.")

                with urllib.request.urlopen(url, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    html = resp.read().decode("utf-8")
                bootstrap = extract_bootstrap_json(html)
                token = bootstrap["token"]
                self.assertEqual(bootstrap["submitMode"], "serve")
                self.assertTrue(isinstance(token, str) and len(token) >= 16)

                payload = {
                    "session_id": "mock-test-1",
                    "mode": "mini_mock",
                    "submitted_at": "2026-12-14T12:00:00Z",
                    "total_time_ms": 12000,
                    "responses": [
                        {
                            "id": "q1",
                            "prompt": "Which status code means Forbidden?",
                            "topic": "HTTP",
                            "answer": "403",
                            "confidence": "sure",
                            "time_spent_ms": 4000,
                        }
                    ],
                }
                body_bytes = json.dumps(payload).encode("utf-8")

                # Missing token -> 403
                req_missing = urllib.request.Request(
                    url + "submit",
                    data=body_bytes,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_missing:
                    urllib.request.urlopen(req_missing, timeout=5)
                self.assertEqual(ctx_missing.exception.code, 403)
                ctx_missing.exception.close()

                # Invalid token -> 403
                req_bad = urllib.request.Request(
                    url + "submit",
                    data=body_bytes,
                    headers={"Content-Type": "application/json", "X-Session-Token": "wrong"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_bad:
                    urllib.request.urlopen(req_bad, timeout=5)
                self.assertEqual(ctx_bad.exception.code, 403)
                ctx_bad.exception.close()

                # Valid token -> 200 and clean exit
                req_ok = urllib.request.Request(
                    url + "submit",
                    data=body_bytes,
                    headers={"Content-Type": "application/json", "X-Session-Token": token},
                    method="POST",
                )
                with urllib.request.urlopen(req_ok, timeout=5) as resp_ok:
                    self.assertEqual(resp_ok.status, 200)

                stdout, stderr = proc.communicate(timeout=10)
                self.assertEqual(proc.returncode, 0, msg=stderr)
                parsed_stdout = json.loads(stdout)
                self.assertEqual(parsed_stdout, payload)
                self.assertTrue(out_path.is_file())
                self.assertEqual(json.loads(out_path.read_text(encoding="utf-8")), payload)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)

    def test_serve_timeout_exits_nonzero(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            in_path = Path(tmp) / "quiz.json"
            in_path.write_text(json.dumps(sample_flashcards()), encoding="utf-8")
            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "quiz_cli.py"),
                    "serve",
                    "--input",
                    str(in_path),
                    "--port",
                    "0",
                    "--timeout",
                    "0.3",
                    "--no-open",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertEqual(proc.stdout.strip(), "")
            self.assertIn("Timed out", proc.stderr)


if __name__ == "__main__":
    unittest.main()

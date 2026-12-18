#!/usr/bin/env python3
"""Zero-dependency CLI for active-recall-quizzer web quiz sessions."""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

TEMPLATE_PATH = Path(__file__).resolve().parent.parent / "assets" / "quiz-template.html"
PLACEHOLDER = "__QUIZ_BOOTSTRAP_JSON__"
MAX_SUBMIT_BYTES = 5 * 1024 * 1024
VALID_MODES = ("mini_mock", "flashcards")
VALID_LANGUAGES = ("en", "vi")
VALID_QUESTION_TYPES = ("mcq", "short_answer", "scenario")


class ValidationError(ValueError):
    """Raised when input quiz JSON or submission payload fails validation."""


def _require_non_empty_str(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"Field '{field}' must be a non-empty string.")
    return value.strip()


def _optional_str(value: Any, field: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError(f"Field '{field}' must be a string when provided.")
    stripped = value.strip()
    return stripped if stripped else None


def _optional_bool(value: Any, field: str, default: bool) -> bool:
    if value is None:
        return default
    if not isinstance(value, bool):
        raise ValidationError(f"Field '{field}' must be a boolean.")
    return value


def validate_quiz_payload(data: Any) -> dict[str, Any]:
    """Validate and normalize quiz input JSON according to web-quiz-schema.md."""
    if not isinstance(data, dict):
        raise ValidationError("Quiz input root must be a JSON object.")

    title = _require_non_empty_str(data.get("title"), "title")
    mode = data.get("mode")
    if mode not in VALID_MODES:
        raise ValidationError(f"Field 'mode' must be one of {VALID_MODES}.")

    raw_session_id = data.get("session_id")
    if raw_session_id is None:
        session_id = f"sess-{secrets.token_hex(6)}"
    else:
        session_id = _require_non_empty_str(raw_session_id, "session_id")

    language = data.get("language", "en")
    if language not in VALID_LANGUAGES:
        raise ValidationError(f"Field 'language' must be one of {VALID_LANGUAGES}.")

    normalized: dict[str, Any] = {
        "session_id": session_id,
        "title": title,
        "mode": mode,
        "language": language,
    }

    time_limit = data.get("time_limit_seconds")
    if mode == "flashcards":
        if time_limit is not None:
            raise ValidationError("Field 'time_limit_seconds' is only supported in 'mini_mock' mode.")
    else:
        if time_limit is not None:
            if isinstance(time_limit, bool) or not isinstance(time_limit, int) or time_limit <= 0:
                raise ValidationError("Field 'time_limit_seconds' must be a positive integer.")
            normalized["time_limit_seconds"] = time_limit

    if mode == "mini_mock":
        raw_questions = data.get("questions")
        if not isinstance(raw_questions, list) or len(raw_questions) == 0:
            raise ValidationError("Field 'questions' must be a non-empty array for 'mini_mock' mode.")

        seen_ids: set[str] = set()
        questions: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_questions):
            prefix = f"questions[{idx}]"
            if not isinstance(item, dict):
                raise ValidationError(f"{prefix} must be an object.")
            qid = _require_non_empty_str(item.get("id"), f"{prefix}.id")
            if qid in seen_ids:
                raise ValidationError(f"Duplicate question id '{qid}'.")
            seen_ids.add(qid)

            qtype = item.get("type")
            if qtype not in VALID_QUESTION_TYPES:
                raise ValidationError(f"{prefix}.type must be one of {VALID_QUESTION_TYPES}.")

            prompt = _require_non_empty_str(item.get("prompt"), f"{prefix}.prompt")
            topic = _optional_str(item.get("topic"), f"{prefix}.topic")
            allow_idk = _optional_bool(item.get("allow_idk"), f"{prefix}.allow_idk", False)
            allow_confidence = _optional_bool(
                item.get("allow_confidence"), f"{prefix}.allow_confidence", True
            )

            q_out: dict[str, Any] = {
                "id": qid,
                "type": qtype,
                "prompt": prompt,
                "allow_idk": allow_idk,
                "allow_confidence": allow_confidence,
            }
            if topic is not None:
                q_out["topic"] = topic

            raw_options = item.get("options")
            if qtype == "mcq":
                if not isinstance(raw_options, list) or len(raw_options) < 2:
                    raise ValidationError(f"{prefix}.options must have at least 2 options for 'mcq'.")
                options = [
                    _require_non_empty_str(opt, f"{prefix}.options[{opt_idx}]")
                    for opt_idx, opt in enumerate(raw_options)
                ]
                q_out["options"] = options
            elif raw_options is not None:
                raise ValidationError(f"{prefix}.options is only allowed for 'mcq' questions.")

            questions.append(q_out)

        normalized["questions"] = questions
    else:
        raw_cards = data.get("cards")
        if not isinstance(raw_cards, list) or len(raw_cards) == 0:
            raise ValidationError("Field 'cards' must be a non-empty array for 'flashcards' mode.")

        seen_ids = set()
        cards: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_cards):
            prefix = f"cards[{idx}]"
            if not isinstance(item, dict):
                raise ValidationError(f"{prefix} must be an object.")
            cid = _require_non_empty_str(item.get("id"), f"{prefix}.id")
            if cid in seen_ids:
                raise ValidationError(f"Duplicate card id '{cid}'.")
            seen_ids.add(cid)

            front = _require_non_empty_str(item.get("front"), f"{prefix}.front")
            back = _require_non_empty_str(item.get("back"), f"{prefix}.back")
            topic = _optional_str(item.get("topic"), f"{prefix}.topic")
            hint = _optional_str(item.get("hint"), f"{prefix}.hint")

            c_out: dict[str, Any] = {
                "id": cid,
                "front": front,
                "back": back,
            }
            if topic is not None:
                c_out["topic"] = topic
            if hint is not None:
                c_out["hint"] = hint
            cards.append(c_out)

        normalized["cards"] = cards

    return normalized


def serialize_json_for_html(obj: Any) -> str:
    """Serialize JSON safely for embedding inside a <script> tag."""
    raw = json.dumps(obj, ensure_ascii=False)
    return (
        raw.replace("</", r"<\/")
        .replace("<!--", r"\u003c!--")
        .replace("-->", r"--\u003e")
        .replace("\u2028", r"\u2028")
        .replace("\u2029", r"\u2029")
    )


def render_quiz_html(
    quiz: dict[str, Any],
    *,
    submit_mode: str,
    token: str | None = None,
    template_path: Path = TEMPLATE_PATH,
) -> str:
    """Render the self-contained HTML page by injecting bootstrap JSON."""
    if submit_mode not in ("serve", "offline"):
        raise ValueError(f"Unsupported submit_mode: {submit_mode}")
    if not template_path.is_file():
        raise FileNotFoundError(f"HTML template not found: {template_path}")

    template = template_path.read_text(encoding="utf-8")
    count = template.count(PLACEHOLDER)
    if count != 1:
        raise ValueError(
            f"Template {template_path} must contain '{PLACEHOLDER}' exactly once (found {count})."
        )

    bootstrap = {
        "submitMode": submit_mode,
        "submitUrl": "/submit" if submit_mode == "serve" else None,
        "token": token,
        "quiz": quiz,
    }
    return template.replace(PLACEHOLDER, serialize_json_for_html(bootstrap), 1)


def load_and_validate_quiz(input_path: Path) -> dict[str, Any]:
    """Read and validate quiz JSON from disk."""
    if not input_path.is_file():
        raise ValidationError(f"Input file not found: {input_path}")
    try:
        raw_text = input_path.read_text(encoding="utf-8")
        data = json.loads(raw_text)
    except (OSError, json.JSONDecodeError) as exc:
        raise ValidationError(f"Failed to parse JSON in {input_path}: {exc}") from exc
    return validate_quiz_payload(data)


def _validate_submission(body: Any, expected_mode: str) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ValidationError("Submission body must be a JSON object.")
    cleaned = {k: v for k, v in body.items() if k != "token"}
    if cleaned.get("mode") != expected_mode:
        raise ValidationError("Submission mode does not match active quiz mode.")
    if expected_mode == "mini_mock" and not isinstance(cleaned.get("responses"), list):
        raise ValidationError("Mini-mock submission requires 'responses' array.")
    if expected_mode == "flashcards" and not isinstance(cleaned.get("ratings"), list):
        raise ValidationError("Flashcards submission requires 'ratings' array.")
    return cleaned


def _write_json_file(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _make_handler(
    html_bytes: bytes,
    token: str,
    expected_mode: str,
    output_path: Path | None,
    state: dict[str, Any],
    submitted_event: threading.Event,
    lock: threading.Lock,
) -> type[BaseHTTPRequestHandler]:
    class QuizHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            # Keep stdout strictly reserved for final result JSON.
            return

        def _send_bytes(self, status: HTTPStatus, content_type: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()

        def _send_json(self, status: HTTPStatus, obj: dict[str, Any]) -> None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self._send_bytes(status, "application/json; charset=utf-8", body)

        def do_GET(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path in ("/", "/index.html"):
                self._send_bytes(HTTPStatus.OK, "text/html; charset=utf-8", html_bytes)
            elif path == "/health":
                self._send_json(HTTPStatus.OK, {"status": "ok"})
            else:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

        def do_POST(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path != "/submit":
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
                return

            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid_content_length"})
                return

            if content_length <= 0 or content_length > MAX_SUBMIT_BYTES:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid_body_size"})
                return

            raw_body = self.rfile.read(content_length)
            try:
                body = json.loads(raw_body.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid_json"})
                return

            header_token = self.headers.get("X-Session-Token")
            body_token = body.get("token") if isinstance(body, dict) else None
            provided_token = header_token if header_token is not None else body_token
            if not isinstance(provided_token, str) or not secrets.compare_digest(provided_token, token):
                self._send_json(HTTPStatus.FORBIDDEN, {"error": "invalid_session_token"})
                return

            try:
                result = _validate_submission(body, expected_mode)
            except ValidationError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            with lock:
                if state["result"] is not None:
                    self._send_json(HTTPStatus.CONFLICT, {"error": "already_submitted"})
                    return
                if output_path is not None:
                    _write_json_file(output_path, result)
                state["result"] = result

            self._send_json(HTTPStatus.OK, {"status": "ok"})
            submitted_event.set()

    return QuizHandler


def cmd_build(args: argparse.Namespace) -> int:
    quiz = load_and_validate_quiz(Path(args.input))
    html = render_quiz_html(quiz, submit_mode="offline", token=None)
    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(html, encoding="utf-8")
    print(f"Built offline quiz HTML: {output_path.resolve()}", file=sys.stderr, flush=True)
    if args.open:
        webbrowser.open(output_path.resolve().as_uri())
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    if args.timeout <= 0:
        raise ValidationError("Argument '--timeout' must be greater than 0.")
    if args.port < 0 or args.port > 65535:
        raise ValidationError("Argument '--port' must be between 0 and 65535.")

    quiz = load_and_validate_quiz(Path(args.input))
    token = secrets.token_urlsafe(16)
    html_bytes = render_quiz_html(quiz, submit_mode="serve", token=token).encode("utf-8")

    output_path = Path(args.output) if args.output else None
    submitted_event = threading.Event()
    lock = threading.Lock()
    state: dict[str, Any] = {"result": None}

    handler = _make_handler(
        html_bytes=html_bytes,
        token=token,
        expected_mode=quiz["mode"],
        output_path=output_path,
        state=state,
        submitted_event=submitted_event,
        lock=lock,
    )

    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    server.daemon_threads = True
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}/"

    server_thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True
    )
    server_thread.start()

    try:
        print(f"Serving quiz at {url}", file=sys.stderr, flush=True)
        if not args.no_open:
            webbrowser.open(url)
        completed = submitted_event.wait(timeout=args.timeout)
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join(timeout=2.0)

    if not completed or state["result"] is None:
        print(
            f"Timed out after {args.timeout}s waiting for quiz submission.",
            file=sys.stderr,
            flush=True,
        )
        return 2

    print(json.dumps(state["result"], ensure_ascii=False, indent=2), flush=True)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Serve or build interactive active-recall web quizzes."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Generate a standalone offline HTML quiz.")
    p_build.add_argument("--input", required=True, help="Path to input quiz JSON file.")
    p_build.add_argument("--output", required=True, help="Path to output HTML file.")
    p_build.add_argument(
        "--open", action="store_true", help="Open generated HTML file in browser."
    )
    p_build.set_defaults(func=cmd_build)

    p_serve = sub.add_parser(
        "serve", help="Serve quiz on 127.0.0.1 and wait for POST /submit result."
    )
    p_serve.add_argument("--input", required=True, help="Path to input quiz JSON file.")
    p_serve.add_argument(
        "--output", required=False, help="Optional path to write submitted result JSON."
    )
    p_serve.add_argument(
        "--port", type=int, default=0, help="Loopback TCP port (default: 0 ephemeral)."
    )
    p_serve.add_argument(
        "--timeout",
        type=float,
        default=1800.0,
        help="Seconds to wait for submission before timing out (default: 1800).",
    )
    p_serve.add_argument(
        "--no-open", action="store_true", help="Do not launch the browser automatically."
    )
    p_serve.set_defaults(func=cmd_serve)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except ValidationError as exc:
        print(f"Error: {exc}", file=sys.stderr, flush=True)
        return 1
    except FileNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr, flush=True)
        return 1
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr, flush=True)
        return 130


if __name__ == "__main__":
    sys.exit(main())

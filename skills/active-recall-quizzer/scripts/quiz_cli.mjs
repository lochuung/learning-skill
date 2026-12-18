#!/usr/bin/env node
/**
 * Zero-dependency Node.js CLI for active-recall-quizzer web quiz sessions.
 * Uses only Node.js built-in modules (Node 18+).
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_PATH = path.resolve(SCRIPT_DIR, "..", "assets", "quiz-template.html");
export const PLACEHOLDER = "__QUIZ_BOOTSTRAP_JSON__";
export const MAX_SUBMIT_BYTES = 5 * 1024 * 1024;
export const VALID_MODES = ["mini_mock", "flashcards"];
export const VALID_LANGUAGES = ["en", "vi"];
export const VALID_QUESTION_TYPES = ["mcq", "short_answer", "scenario"];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireNonEmptyStr(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError(`Field '${field}' must be a non-empty string.`);
  }
  return value.trim();
}

function optionalStr(value, field) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new ValidationError(`Field '${field}' must be a string when provided.`);
  }
  const stripped = value.trim();
  return stripped ? stripped : null;
}

function optionalBool(value, field, defaultVal) {
  if (value === undefined || value === null) {
    return defaultVal;
  }
  if (typeof value !== "boolean") {
    throw new ValidationError(`Field '${field}' must be a boolean.`);
  }
  return value;
}

export function validateQuizPayload(data) {
  if (!isPlainObject(data)) {
    throw new ValidationError("Quiz input root must be a JSON object.");
  }

  const title = requireNonEmptyStr(data.title, "title");
  const mode = data.mode;
  if (!VALID_MODES.includes(mode)) {
    throw new ValidationError(`Field 'mode' must be one of (${VALID_MODES.join(", ")}).`);
  }

  let sessionId;
  if (data.session_id === undefined || data.session_id === null) {
    sessionId = `sess-${crypto.randomBytes(6).toString("hex")}`;
  } else {
    sessionId = requireNonEmptyStr(data.session_id, "session_id");
  }

  const language = data.language === undefined ? "en" : data.language;
  if (!VALID_LANGUAGES.includes(language)) {
    throw new ValidationError(`Field 'language' must be one of (${VALID_LANGUAGES.join(", ")}).`);
  }

  const normalized = {
    session_id: sessionId,
    title,
    mode,
    language,
  };

  const timeLimit = data.time_limit_seconds;
  if (mode === "flashcards") {
    if (timeLimit !== undefined && timeLimit !== null) {
      throw new ValidationError("Field 'time_limit_seconds' is only supported in 'mini_mock' mode.");
    }
  } else if (timeLimit !== undefined && timeLimit !== null) {
    if (typeof timeLimit !== "number" || !Number.isInteger(timeLimit) || timeLimit <= 0) {
      throw new ValidationError("Field 'time_limit_seconds' must be a positive integer.");
    }
    normalized.time_limit_seconds = timeLimit;
  }

  if (mode === "mini_mock") {
    const rawQuestions = data.questions;
    if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
      throw new ValidationError("Field 'questions' must be a non-empty array for 'mini_mock' mode.");
    }

    const seenIds = new Set();
    const questions = [];
    for (let idx = 0; idx < rawQuestions.length; idx++) {
      const item = rawQuestions[idx];
      const prefix = `questions[${idx}]`;
      if (!isPlainObject(item)) {
        throw new ValidationError(`${prefix} must be an object.`);
      }
      const qid = requireNonEmptyStr(item.id, `${prefix}.id`);
      if (seenIds.has(qid)) {
        throw new ValidationError(`Duplicate question id '${qid}'.`);
      }
      seenIds.add(qid);

      const qtype = item.type;
      if (!VALID_QUESTION_TYPES.includes(qtype)) {
        throw new ValidationError(`${prefix}.type must be one of (${VALID_QUESTION_TYPES.join(", ")}).`);
      }

      const prompt = requireNonEmptyStr(item.prompt, `${prefix}.prompt`);
      const topic = optionalStr(item.topic, `${prefix}.topic`);
      const allowIdk = optionalBool(item.allow_idk, `${prefix}.allow_idk`, false);
      const allowConfidence = optionalBool(item.allow_confidence, `${prefix}.allow_confidence`, true);

      const qOut = {
        id: qid,
        type: qtype,
        prompt,
        allow_idk: allowIdk,
        allow_confidence: allowConfidence,
      };
      if (topic !== null) {
        qOut.topic = topic;
      }

      const rawOptions = item.options;
      if (qtype === "mcq") {
        if (!Array.isArray(rawOptions) || rawOptions.length < 2) {
          throw new ValidationError(`${prefix}.options must have at least 2 options for 'mcq'.`);
        }
        qOut.options = rawOptions.map((opt, optIdx) =>
          requireNonEmptyStr(opt, `${prefix}.options[${optIdx}]`)
        );
      } else if (rawOptions !== undefined && rawOptions !== null) {
        throw new ValidationError(`${prefix}.options is only allowed for 'mcq' questions.`);
      }

      questions.push(qOut);
    }

    normalized.questions = questions;
  } else {
    const rawCards = data.cards;
    if (!Array.isArray(rawCards) || rawCards.length === 0) {
      throw new ValidationError("Field 'cards' must be a non-empty array for 'flashcards' mode.");
    }

    const seenIds = new Set();
    const cards = [];
    for (let idx = 0; idx < rawCards.length; idx++) {
      const item = rawCards[idx];
      const prefix = `cards[${idx}]`;
      if (!isPlainObject(item)) {
        throw new ValidationError(`${prefix} must be an object.`);
      }
      const cid = requireNonEmptyStr(item.id, `${prefix}.id`);
      if (seenIds.has(cid)) {
        throw new ValidationError(`Duplicate card id '${cid}'.`);
      }
      seenIds.add(cid);

      const front = requireNonEmptyStr(item.front, `${prefix}.front`);
      const back = requireNonEmptyStr(item.back, `${prefix}.back`);
      const topic = optionalStr(item.topic, `${prefix}.topic`);
      const hint = optionalStr(item.hint, `${prefix}.hint`);

      const cOut = {
        id: cid,
        front,
        back,
      };
      if (topic !== null) {
        cOut.topic = topic;
      }
      if (hint !== null) {
        cOut.hint = hint;
      }
      cards.push(cOut);
    }

    normalized.cards = cards;
  }

  return normalized;
}

export function serializeJsonForHtml(obj) {
  const raw = JSON.stringify(obj);
  return raw
    .replace(/<\//g, "<\\/")
    .replace(/<!--/g, "\\u003c!--")
    .replace(/-->/g, "--\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function renderQuizHtml(quiz, { submitMode, token = null, templatePath = TEMPLATE_PATH }) {
  if (submitMode !== "serve" && submitMode !== "offline") {
    throw new Error(`Unsupported submitMode: ${submitMode}`);
  }
  if (!fs.existsSync(templatePath) || !fs.statSync(templatePath).isFile()) {
    const err = new Error(`HTML template not found: ${templatePath}`);
    err.code = "ENOENT";
    throw err;
  }

  const template = fs.readFileSync(templatePath, "utf8");
  const occurrences = template.split(PLACEHOLDER).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `Template ${templatePath} must contain '${PLACEHOLDER}' exactly once (found ${occurrences}).`
    );
  }

  const bootstrap = {
    submitMode,
    submitUrl: submitMode === "serve" ? "/submit" : null,
    token,
    quiz,
  };
  return template.replace(PLACEHOLDER, () => serializeJsonForHtml(bootstrap));
}

export function loadAndValidateQuiz(inputPath) {
  if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isFile()) {
    throw new ValidationError(`Input file not found: ${inputPath}`);
  }
  let data;
  try {
    const rawText = fs.readFileSync(inputPath, "utf8");
    data = JSON.parse(rawText);
  } catch (err) {
    throw new ValidationError(`Failed to parse JSON in ${inputPath}: ${err.message}`);
  }
  return validateQuizPayload(data);
}

export function validateSubmission(body, expectedMode) {
  if (!isPlainObject(body)) {
    throw new ValidationError("Submission body must be a JSON object.");
  }
  const cleaned = {};
  for (const [key, value] of Object.entries(body)) {
    if (key !== "token") {
      cleaned[key] = value;
    }
  }
  if (cleaned.mode !== expectedMode) {
    throw new ValidationError("Submission mode does not match active quiz mode.");
  }
  if (expectedMode === "mini_mock" && !Array.isArray(cleaned.responses)) {
    throw new ValidationError("Mini-mock submission requires 'responses' array.");
  }
  if (expectedMode === "flashcards" && !Array.isArray(cleaned.ratings)) {
    throw new ValidationError("Flashcards submission requires 'ratings' array.");
  }
  return cleaned;
}

function writeJsonFile(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + "\n", "utf8");
}

function tokensEqual(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") {
    return false;
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function openBrowser(target) {
  let cmd;
  let args;
  if (process.platform === "win32") {
    cmd = "rundll32.exe";
    args = ["url.dll,FileProtocolHandler", target];
  } else if (process.platform === "darwin") {
    cmd = "open";
    args = [target];
  } else {
    cmd = "xdg-open";
    args = [target];
  }
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", (err) => {
      process.stderr.write(`Warning: could not open browser automatically (${err.message}).\n`);
    });
    child.unref();
  } catch (err) {
    process.stderr.write(`Warning: could not open browser automatically (${err.message}).\n`);
  }
}

function parseCliArgs(argv) {
  if (!argv || argv.length === 0) {
    throw new ValidationError("Missing subcommand. Expected 'serve' or 'build'.");
  }

  const command = argv[0];
  if (command === "--help" || command === "-h") {
    return { command: "help" };
  }
  if (command !== "serve" && command !== "build") {
    throw new ValidationError(`Unknown subcommand '${command}'. Expected 'serve' or 'build'.`);
  }

  const opts = {
    command,
    input: null,
    output: null,
    port: 0,
    timeout: 1800,
    open: false,
    noOpen: false,
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return { command: "help" };
    }

    let flag = arg;
    let inlineVal = null;
    const eqIdx = arg.indexOf("=");
    if (arg.startsWith("--") && eqIdx !== -1) {
      flag = arg.slice(0, eqIdx);
      inlineVal = arg.slice(eqIdx + 1);
    }

    const readValue = () => {
      if (inlineVal !== null) return inlineVal;
      if (i + 1 >= argv.length) {
        throw new ValidationError(`Argument '${flag}' requires a value.`);
      }
      i += 1;
      return argv[i];
    };

    if (flag === "--input") {
      opts.input = readValue();
    } else if (flag === "--output") {
      opts.output = readValue();
    } else if (flag === "--open" && command === "build") {
      opts.open = true;
    } else if (flag === "--no-open" && command === "serve") {
      opts.noOpen = true;
    } else if (flag === "--port" && command === "serve") {
      const raw = readValue();
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new ValidationError("Argument '--port' must be an integer between 0 and 65535.");
      }
      opts.port = parsed;
    } else if (flag === "--timeout" && command === "serve") {
      const raw = readValue();
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new ValidationError("Argument '--timeout' must be greater than 0.");
      }
      opts.timeout = parsed;
    } else {
      throw new ValidationError(`Unrecognized argument '${arg}' for '${command}'.`);
    }
  }

  if (!opts.input) {
    throw new ValidationError("Argument '--input' is required.");
  }
  if (command === "build" && !opts.output) {
    throw new ValidationError("Argument '--output' is required for 'build'.");
  }
  return opts;
}

function cmdBuild(opts) {
  const quiz = loadAndValidateQuiz(path.resolve(opts.input));
  const html = renderQuizHtml(quiz, { submitMode: "offline", token: null });
  const outputPath = path.resolve(opts.output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, html, "utf8");
  process.stderr.write(`Built offline quiz HTML: ${outputPath}\n`);
  if (opts.open) {
    openBrowser(pathToFileURL(outputPath).href);
  }
  return 0;
}

function sendBytes(res, status, contentType, bodyBuffer, onDone) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": String(bodyBuffer.length),
    "Cache-Control": "no-store",
    Connection: "close",
  });
  res.end(bodyBuffer, onDone);
}

function sendJson(res, status, obj, onDone) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  sendBytes(res, status, "application/json; charset=utf-8", body, onDone);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const rawHeaderLen = req.headers["content-length"];
    if (rawHeaderLen !== undefined) {
      const headerLen = Number(rawHeaderLen);
      if (!Number.isInteger(headerLen) || headerLen < 0) {
        reject(new ValidationError("invalid_content_length"));
        return;
      }
      if (headerLen === 0 || headerLen > maxBytes) {
        reject(new ValidationError("invalid_body_size"));
        return;
      }
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        reject(new ValidationError("invalid_body_size"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (totalBytes <= 0) {
        reject(new ValidationError("invalid_body_size"));
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(JSON.parse(text));
      } catch {
        reject(new ValidationError("invalid_json"));
      }
    });

    req.on("error", () => {
      if (settled) return;
      settled = true;
      reject(new ValidationError("invalid_json"));
    });
  });
}

async function cmdServe(opts) {
  const quiz = loadAndValidateQuiz(path.resolve(opts.input));
  const token = crypto.randomBytes(16).toString("base64url");
  const htmlBuffer = Buffer.from(
    renderQuizHtml(quiz, { submitMode: "serve", token }),
    "utf8"
  );
  const outputPath = opts.output ? path.resolve(opts.output) : null;

  const state = { result: null };

  return await new Promise((resolveExit) => {
    let finished = false;
    let timeoutHandle = null;

    const shutdown = (code, callback) => {
      if (finished) return;
      finished = true;
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
      process.removeListener("SIGINT", onSigint);
      server.close(() => {
        if (callback) callback();
        resolveExit(code);
      });
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
    };

    const onSigint = () => {
      process.stderr.write("Interrupted.\n");
      shutdown(130);
    };
    process.on("SIGINT", onSigint);

    const server = http.createServer(async (req, res) => {
      const reqPath = (req.url || "/").split("?", 1)[0];

      if (req.method === "GET") {
        if (reqPath === "/" || reqPath === "/index.html") {
          sendBytes(res, 200, "text/html; charset=utf-8", htmlBuffer);
        } else if (reqPath === "/health") {
          sendJson(res, 200, { status: "ok" });
        } else {
          sendJson(res, 404, { error: "not_found" });
        }
        return;
      }

      if (req.method === "POST") {
        if (reqPath !== "/submit") {
          sendJson(res, 404, { error: "not_found" });
          return;
        }

        let body;
        try {
          body = await readJsonBody(req, MAX_SUBMIT_BYTES);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }

        const headerToken = req.headers["x-session-token"];
        const bodyToken = isPlainObject(body) ? body.token : undefined;
        const providedToken = headerToken !== undefined ? headerToken : bodyToken;
        if (!tokensEqual(providedToken, token)) {
          sendJson(res, 403, { error: "invalid_session_token" });
          return;
        }

        let result;
        try {
          result = validateSubmission(body, quiz.mode);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }

        if (state.result !== null) {
          sendJson(res, 409, { error: "already_submitted" });
          return;
        }

        state.result = result;
        if (outputPath !== null) {
          writeJsonFile(outputPath, result);
        }

        sendJson(res, 200, { status: "ok" }, () => {
          shutdown(0, () => {
            process.stdout.write(JSON.stringify(state.result, null, 2) + "\n");
          });
        });
        return;
      }

      sendJson(res, 405, { error: "method_not_allowed" });
    });

    server.on("error", (err) => {
      process.stderr.write(`Error: ${err.message}\n`);
      shutdown(1);
    });

    server.listen(opts.port, "127.0.0.1", () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : opts.port;
      const url = `http://127.0.0.1:${actualPort}/`;
      process.stderr.write(`Serving quiz at ${url}\n`);
      if (!opts.noOpen) {
        openBrowser(url);
      }
      timeoutHandle = setTimeout(() => {
        process.stderr.write(`Timed out after ${opts.timeout}s waiting for quiz submission.\n`);
        shutdown(2);
      }, Math.round(opts.timeout * 1000));
    });
  });
}

function printHelp() {
  process.stderr.write(
    [
      "Usage:",
      "  node quiz_cli.mjs build --input <quiz.json> --output <quiz.html> [--open]",
      "  node quiz_cli.mjs serve --input <quiz.json> [--output <result.json>] [--port 0] [--timeout 1800] [--no-open]",
      "",
    ].join("\n")
  );
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.command === "help") {
      printHelp();
      return 0;
    }
    if (opts.command === "build") {
      return cmdBuild(opts);
    }
    return await cmdServe(opts);
  } catch (err) {
    if (err instanceof ValidationError || err.code === "ENOENT") {
      process.stderr.write(`Error: ${err.message}\n`);
      return 1;
    }
    process.stderr.write(`Error: ${err.message || String(err)}\n`);
    return 1;
  }
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
})();

if (isEntrypoint) {
  main().then((code) => {
    process.exitCode = code;
  });
}

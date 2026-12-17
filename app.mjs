import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify as mockClassify } from "./mock-ai.mjs";

export const MODEL_TIMEOUT_MS = 300;
export const TOPICS = ["delivery", "pricing", "other"];

const INVALID_INPUT = Object.freeze({ status: "invalid_input" });
const MANUAL_REVIEW = Object.freeze({ status: "manual_review", topic: null, draft: null });

const html = await readFile(new URL("./index.html", import.meta.url));
const viewScript = await readFile(new URL("./triage-view.mjs", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

export function parseInput(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const text = body?.text;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}

// The model is untrusted: anything other than a JSON object with a known topic
// and a non-blank draft goes to a human, never to the page as a "ready" answer.
export function parseModelOutput(raw) {
  if (typeof raw !== "string") return null;
  let output;
  try {
    output = JSON.parse(raw);
  } catch {
    return null;
  }
  const { topic, draft } = output ?? {};
  if (!TOPICS.includes(topic)) return null;
  if (typeof draft !== "string" || draft.trim() === "") return null;
  return { topic, draft };
}

// Races the model against the timer instead of only aborting it: a provider that
// ignores the signal must not hold the request past the limit. The abort still
// fires so a provider that honours it (like the mock) stops its own work.
async function callModel(classify, text, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Model did not answer in ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function triage(text, { classify = mockClassify, timeoutMs = MODEL_TIMEOUT_MS } = {}) {
  let raw;
  try {
    raw = await callModel(classify, text, timeoutMs);
  } catch {
    return MANUAL_REVIEW;
  }
  const result = parseModelOutput(raw);
  return result ? { status: "ready", ...result } : MANUAL_REVIEW;
}

async function handleTriage(request, response, options) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = parseInput(Buffer.concat(chunks).toString("utf8"));
  if (text === null) return json(response, 400, INVALID_INPUT);
  return json(response, 200, await triage(text, options));
}

export function createApp(options = {}) {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method === "GET" && request.url === "/triage-view.mjs") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(viewScript);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response, options);
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

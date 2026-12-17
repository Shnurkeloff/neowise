import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp, MODEL_TIMEOUT_MS } from "../app.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
// A regression in the model cut-off would otherwise hang the suite instead of failing it.
const CLIENT_TIMEOUT_MS = 2_000;

async function startServer(options) {
  const server = createApp(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close() {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

async function postTriage(baseUrl, rawBody) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
    signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
  });
  return { status: response.status, body: await response.json() };
}

const postText = (baseUrl, text) => postTriage(baseUrl, JSON.stringify({ text }));

describe("POST /api/triage with the bundled mock model", () => {
  let app;
  before(async () => {
    app = await startServer();
  });
  after(() => app.close());

  for (const [text, topic] of [
    ["Когда будет доставка заказа?", "delivery"],
    ["Какая цена подписки?", "pricing"],
    ["Хочу сменить пароль", "other"],
  ]) {
    test(`returns ready with topic ${topic}`, async () => {
      const { status, body } = await postText(app.baseUrl, text);
      assert.equal(status, 200);
      assert.equal(body.status, "ready");
      assert.equal(body.topic, topic);
      assert.ok(typeof body.draft === "string" && body.draft.trim() !== "");
    });
  }

  for (const tag of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]", "[timeout]"]) {
    test(`falls back to manual_review on ${tag}`, async () => {
      const { status, body } = await postText(app.baseUrl, `Где моя доставка? ${tag}`);
      assert.equal(status, 200);
      assert.deepEqual(body, MANUAL_REVIEW);
    });
  }

  test("does not wait for a slow model beyond the limit", async () => {
    const startedAt = performance.now();
    const { body } = await postText(app.baseUrl, "[timeout]");
    const elapsed = performance.now() - startedAt;
    assert.deepEqual(body, MANUAL_REVIEW);
    // The mock sleeps 1200 ms on [timeout]; answering well before that proves the cut-off.
    assert.ok(elapsed < 1_000, `answered after ${Math.round(elapsed)} ms`);
  });

  for (const [name, rawBody] of [
    ["empty text", JSON.stringify({ text: "" })],
    ["whitespace-only text", JSON.stringify({ text: " \n\t " })],
    ["missing text", JSON.stringify({})],
    ["numeric text", JSON.stringify({ text: 42 })],
    ["null text", JSON.stringify({ text: null })],
    ["array text", JSON.stringify({ text: ["доставка"] })],
    ["null body", "null"],
    ["array body", JSON.stringify(["доставка"])],
    ["broken JSON", '{"text": "доставка"'],
    ["empty body", ""],
  ]) {
    test(`rejects ${name} with 400 invalid_input`, async () => {
      const { status, body } = await postTriage(app.baseUrl, rawBody);
      assert.equal(status, 400);
      assert.deepEqual(body, { status: "invalid_input" });
    });
  }

  test("serves the page and the view module it imports", async () => {
    for (const path of ["/", "/triage-view.mjs"]) {
      const response = await fetch(`${app.baseUrl}${path}`);
      assert.equal(response.status, 200, path);
      await response.arrayBuffer();
    }
  });
});

describe("POST /api/triage with a misbehaving model", () => {
  async function triageWith(classify) {
    const app = await startServer({ classify });
    try {
      return await postText(app.baseUrl, "Где моя доставка?");
    } finally {
      await app.close();
    }
  }

  test("cuts off a model that ignores the abort signal and aborts it", async () => {
    let receivedSignal;
    const startedAt = performance.now();
    const { status, body } = await triageWith((_text, { signal }) => {
      receivedSignal = signal;
      return new Promise(() => {});
    });
    const elapsed = performance.now() - startedAt;
    assert.equal(status, 200);
    assert.deepEqual(body, MANUAL_REVIEW);
    assert.ok(elapsed < MODEL_TIMEOUT_MS + 500, `answered after ${Math.round(elapsed)} ms`);
    assert.equal(receivedSignal.aborted, true);
  });

  test("falls back when the model throws synchronously", async () => {
    const { body } = await triageWith(() => {
      throw new Error("boom");
    });
    assert.deepEqual(body, MANUAL_REVIEW);
  });

  test("falls back when the model returns a non-string", async () => {
    const { body } = await triageWith(async () => ({ topic: "delivery", draft: "Ок" }));
    assert.deepEqual(body, MANUAL_REVIEW);
  });

  test("falls back when the model returns JSON null", async () => {
    const { body } = await triageWith(async () => "null");
    assert.deepEqual(body, MANUAL_REVIEW);
  });

  test("passes through only topic and draft from the model", async () => {
    const { body } = await triageWith(async () =>
      JSON.stringify({ topic: "other", draft: "Ответ", status: "hijacked", debug: "secret" }),
    );
    assert.deepEqual(body, { status: "ready", topic: "other", draft: "Ответ" });
  });
});

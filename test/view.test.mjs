import { test } from "node:test";
import assert from "node:assert/strict";
import { loadingView, render, toView } from "../triage-view.mjs";

function fakePage() {
  return {
    status: { textContent: "", dataset: {} },
    result: { hidden: true },
    topic: { textContent: "" },
    draft: { value: "" },
  };
}

const READY = { status: "ready", topic: "delivery", draft: "Спасибо за обращение." };

function pageWithDraft() {
  const page = fakePage();
  render(page, toView(200, READY));
  assert.equal(page.draft.value, READY.draft);
  assert.equal(page.topic.textContent, "Доставка");
  assert.equal(page.result.hidden, false);
  return page;
}

function assertDraftCleared(page) {
  assert.equal(page.draft.value, "");
  assert.equal(page.topic.textContent, "");
  assert.equal(page.result.hidden, true);
}

test("manual_review clears the previous draft and asks for manual triage", () => {
  const page = pageWithDraft();
  render(page, toView(200, { status: "manual_review", topic: null, draft: null }));
  assertDraftCleared(page);
  assert.equal(page.status.dataset.kind, "manual_review");
  assert.match(page.status.textContent, /вручную/);
});

for (const [name, httpStatus, body] of [
  ["a network error", 0, null],
  ["a server error", 500, { status: "server_error" }],
  ["a ready answer with an unknown topic", 200, { ...READY, topic: "refund" }],
  ["a ready answer with a blank draft", 200, { ...READY, draft: "  " }],
]) {
  test(`${name} clears the previous draft and asks for manual triage`, () => {
    const page = pageWithDraft();
    render(page, toView(httpStatus, body));
    assertDraftCleared(page);
    assert.equal(page.status.dataset.kind, "manual_review");
    assert.match(page.status.textContent, /вручную/);
  });
}

test("a new request clears the previous draft while it is pending", () => {
  const page = pageWithDraft();
  render(page, loadingView);
  assertDraftCleared(page);
});

test("invalid input clears the previous draft", () => {
  const page = pageWithDraft();
  render(page, toView(400, { status: "invalid_input" }));
  assertDraftCleared(page);
  assert.equal(page.status.dataset.kind, "invalid_input");
});

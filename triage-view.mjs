// Shared by the page (served at /triage-view.mjs) and the tests, so the tests
// exercise the same code that clears the draft in the browser.

const TOPIC_LABELS = { delivery: "Доставка", pricing: "Цена", other: "Другое" };

const MANUAL_REVIEW_MESSAGE =
  "AI не смог надёжно разобрать заявку. Определите тему и подготовьте ответ вручную.";
const SERVICE_ERROR_MESSAGE =
  "Сервис разбора не ответил. Разберите заявку вручную или попробуйте ещё раз.";

export const loadingView = { kind: "loading", topic: "", draft: "", message: "Разбираем заявку…" };
export const invalidInputView = { kind: "invalid_input", topic: "", draft: "", message: "Введите текст заявки." };

function isReady(body) {
  return (
    body?.status === "ready" &&
    Object.hasOwn(TOPIC_LABELS, body.topic) &&
    typeof body.draft === "string" &&
    body.draft.trim() !== ""
  );
}

// httpStatus is 0 when the request itself failed (network error, client timeout).
// Every view sets topic and draft, so rendering any of them replaces whatever
// the previous request left on the page.
export function toView(httpStatus, body) {
  if (httpStatus === 200 && isReady(body)) {
    return { kind: "ready", topic: TOPIC_LABELS[body.topic], draft: body.draft, message: "" };
  }
  if (httpStatus === 400 && body?.status === "invalid_input") return invalidInputView;
  const message = body?.status === "manual_review" ? MANUAL_REVIEW_MESSAGE : SERVICE_ERROR_MESSAGE;
  return { kind: "manual_review", topic: "", draft: "", message };
}

export function render(page, view) {
  page.status.textContent = view.message;
  page.status.dataset.kind = view.kind;
  page.topic.textContent = view.topic;
  page.draft.value = view.draft;
  page.result.hidden = view.kind !== "ready";
}

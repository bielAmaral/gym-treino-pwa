/**
 * Coach IA — chat no PWA (requer Netlify Function ou endpoint configurado).
 */
import { buildChatPayload, COACH_SUGGESTIONS } from "./coach-context.js";

const COACH_STORAGE = "gym-treino-coach-v1";
const ENDPOINT_STORAGE = "gym-treino-coach-endpoint-v1";

const DEFAULT_ENDPOINT = "/.netlify/functions/coach";

/** @type {import("./coach.js").CoachDeps | null} */
let deps = null;

function loadCoachState() {
  try {
    const raw = localStorage.getItem(COACH_STORAGE);
    if (!raw) return { messages: [] };
    const parsed = JSON.parse(raw);
    return { messages: Array.isArray(parsed.messages) ? parsed.messages : [] };
  } catch {
    return { messages: [] };
  }
}

function saveCoachState(state) {
  localStorage.setItem(
    COACH_STORAGE,
    JSON.stringify({ messages: (state.messages || []).slice(-40) })
  );
}

function getEndpoint() {
  const custom = localStorage.getItem(ENDPOINT_STORAGE);
  if (custom && custom.startsWith("http")) return custom.trim();
  if (custom && custom.startsWith("/")) return custom.trim();
  return DEFAULT_ENDPOINT;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAssistantHtml(text) {
  const safe = escapeHtml(text);
  return safe
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br />");
}

function renderCoachMessages() {
  const list = document.getElementById("coach-messages");
  if (!list) return;
  const state = loadCoachState();
  if (!state.messages.length) {
    list.innerHTML =
      '<p class="coach-empty">Pergunte sobre substituições, ordem dos exercícios, joelho ou refeições do plano.</p>';
    return;
  }
  list.innerHTML = state.messages
    .map((m) => {
      const role = m.role === "user" ? "user" : "assistant";
      const body =
        role === "assistant"
          ? formatAssistantHtml(m.content)
          : escapeHtml(m.content).replace(/\n/g, "<br />");
      return `<article class="coach-bubble coach-bubble--${role}" role="listitem"><div class="coach-bubble__inner">${body}</div></article>`;
    })
    .join("");
  list.scrollTop = list.scrollHeight;
}

function setCoachBusy(busy) {
  const btn = document.getElementById("coach-send");
  const input = document.getElementById("coach-input");
  if (btn) {
    btn.disabled = busy;
    btn.textContent = busy ? "…" : "Enviar";
  }
  if (input) {
    input.disabled = busy;
  }
}

async function sendCoachMessage(text) {
  const message = (text || "").trim();
  if (!message || !deps?.getSnapshot) return;

  const state = loadCoachState();
  state.messages.push({ role: "user", content: message, at: Date.now() });
  saveCoachState(state);
  renderCoachMessages();
  setCoachBusy(true);

  const payload = buildChatPayload(state.messages, message, deps.getSnapshot());

  try {
    const res = await fetch(getEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const hint =
        data.error ||
        (res.status === 503
          ? "Coach não configurado no servidor (COACH_API_KEY na Netlify)."
          : `Erro ${res.status}`);
      throw new Error(hint);
    }
    const reply = data.reply || data.message || "";
    if (!reply) {
      throw new Error("Resposta vazia do servidor.");
    }
    state.messages.push({ role: "assistant", content: reply, at: Date.now() });
    saveCoachState(state);
    renderCoachMessages();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.showToast?.(msg, { variant: "warning" });
    state.messages.push({
      role: "assistant",
      content: `Não consegui responder agora.\n\n${msg}\n\nDica: faça deploy na Netlify e defina COACH_API_KEY (xAI ou OpenAI).`,
      at: Date.now(),
    });
    saveCoachState(state);
    renderCoachMessages();
  } finally {
    setCoachBusy(false);
    document.getElementById("coach-input")?.focus();
  }
}

function renderCoachChips() {
  const host = document.getElementById("coach-chips");
  if (!host) return;
  host.innerHTML = COACH_SUGGESTIONS.map(
    (label) =>
      `<button type="button" class="btn btn--chip coach-chip" data-coach-chip>${escapeHtml(label)}</button>`
  ).join("");
}

function initCoachForm() {
  document.getElementById("coach-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("coach-input");
    const val = input?.value || "";
    if (input) input.value = "";
    sendCoachMessage(val);
  });

  document.getElementById("coach-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-coach-chip]");
    if (!btn) return;
    sendCoachMessage(btn.textContent || "");
  });

  document.getElementById("coach-clear")?.addEventListener("click", async () => {
    const ok = await deps?.confirm?.({
      title: "Limpar conversa?",
      message: "Apaga o histórico do coach neste aparelho.",
      confirmLabel: "Limpar",
      cancelLabel: "Cancelar",
    });
    if (!ok) return;
    saveCoachState({ messages: [] });
    renderCoachMessages();
    deps?.showToast?.("Conversa limpa.", { variant: "success" });
  });

  const endpointInput = document.getElementById("coach-endpoint");
  if (endpointInput) {
    endpointInput.value = getEndpoint();
    endpointInput.addEventListener("change", () => {
      const v = endpointInput.value.trim();
      if (v) localStorage.setItem(ENDPOINT_STORAGE, v);
    });
  }
}

/**
 * @typedef {{ showToast: Function, getSnapshot: () => object, confirm?: (opts: object) => Promise<boolean> }} CoachDeps
 * @param {CoachDeps} coachDeps
 */
export function initCoachUi(coachDeps) {
  deps = coachDeps;
  renderCoachChips();
  initCoachForm();
  renderCoachMessages();
}

export function refreshCoachOnShow() {
  renderCoachMessages();
}

export function showCoachMain() {
  const hist = document.getElementById("coach-history-view");
  const main = document.getElementById("coach-main-view");
  if (hist) hist.hidden = true;
  if (main) main.hidden = false;
}

export function isCoachHistoryVisible() {
  const hist = document.getElementById("coach-history-view");
  return hist && !hist.hidden;
}
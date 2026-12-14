import { PRESET_WORKOUTS, getPresetKgHints, HYBRID_WEEK_SCHEDULE } from "./presets.js";
import { sanitizeKgInput } from "./sanitize-kg.js";
import { sanitizeRepsInput } from "./sanitize-reps.js";
import {
  buildWorkoutSummaryStatsHtml,
  computeLoadComparison,
  computeWorkoutSummary,
  closeWorkoutSummaryModal,
  findPreviousWorkoutEntry,
  getWorkoutSummaryFromHistoryEntry,
  initWorkoutSummaryModal,
  openWorkoutSummaryModal,
} from "./workout-summary.js";
import { initTimerUi, primeAudioForTimer, startCountdown } from "./timer.js";
import {
  initDietUi,
  isDietHistoryVisible,
  refreshDietOnShow,
  showDietHistory,
  showDietMain,
} from "./diet.js";
import { initCoachUi, refreshCoachOnShow } from "./coach.js";

/** Treino PWA — planilha local, offline neste aparelho. */
const STORAGE = "gym-treino-pwa-v1";

function getPresetWorkouts() {
  return PRESET_WORKOUTS;
}

const defaultState = () => ({
  session: {
    dayKey: dayKeyFromDate(new Date()),
    exercises: [],
    sourcePresetId: null,
  },
  history: [],
  /** @type {Record<string, Record<string, string[]>>} presetId → nome do ex. → [kg por série] */
  lastWeights: {},
  /** @type {Record<string, Record<string, string[]>>} presetId → nome do ex. → [reps por série] */
  lastReps: {},
});

function readLastWeights(parsed) {
  const w = parsed && parsed.lastWeights;
  if (!w || typeof w !== "object" || Array.isArray(w)) {
    return {};
  }
  return w;
}

function readLastReps(parsed) {
  const r = parsed && parsed.lastReps;
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    return {};
  }
  return r;
}

function dayKeyFromDate(d) {
  return (
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")
  );
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed.session) return defaultState();
    const today = dayKeyFromDate(new Date());
    const hist = Array.isArray(parsed.history) ? parsed.history : [];
    if (parsed.session.dayKey === today) {
      const exercises = Array.isArray(parsed.session.exercises) ? parsed.session.exercises : [];
      exercises.forEach((ex) => enforceExerciseSetPlan(ex));
      return {
        session: {
          dayKey: parsed.session.dayKey,
          exercises,
          sourcePresetId: typeof parsed.session.sourcePresetId === "string" ? parsed.session.sourcePresetId : null,
        },
        history: hist,
        lastWeights: readLastWeights(parsed),
        lastReps: readLastReps(parsed),
      };
    }
    if (Array.isArray(parsed.session.exercises) && parsed.session.exercises.length) {
      hist.unshift({
        dayKey: parsed.session.dayKey,
        at: Date.now(),
        exercises: JSON.parse(JSON.stringify(parsed.session.exercises)),
      });
    }
    return {
      session: { dayKey: today, exercises: [], sourcePresetId: null },
      history: hist,
      lastWeights: readLastWeights(parsed),
      lastReps: readLastReps(parsed),
    };
  } catch {
    return defaultState();
  }
}

let state = loadState();
if (!state.lastWeights) {
  state.lastWeights = {};
}
if (!state.lastReps) {
  state.lastReps = {};
}

/** @param {{ actualReps?: string | number | null | undefined }} set */
function getSetLoggedRepsString(set) {
  if (!set || set.actualReps == null) {
    return "";
  }
  const s = sanitizeRepsInput(String(set.actualReps));
  return s;
}

function recordLastWeightsFromSession(presetId, exercises) {
  if (!presetId || !exercises || !exercises.length) {
    return;
  }
  if (!state.lastWeights) {
    state.lastWeights = {};
  }
  if (!state.lastReps) {
    state.lastReps = {};
  }
  const prevMap = state.lastWeights[presetId] && typeof state.lastWeights[presetId] === "object" ? state.lastWeights[presetId] : {};
  const prevRepsMap = state.lastReps[presetId] && typeof state.lastReps[presetId] === "object" ? state.lastReps[presetId] : {};
  const map = {};
  const repsMap = {};
  for (const ex of exercises) {
    const oldArr = Array.isArray(prevMap[ex.name]) ? prevMap[ex.name] : [];
    const oldRepsArr = Array.isArray(prevRepsMap[ex.name]) ? prevRepsMap[ex.name] : [];
    map[ex.name] = (ex.sets || []).map((s, i) => {
      const typed = s.kg == null || String(s.kg).trim() === "" ? "" : sanitizeKgInput(String(s.kg));
      if (typed !== "") {
        return typed;
      }
      const fallback = oldArr[i] != null && String(oldArr[i]).trim() !== "" ? sanitizeKgInput(String(oldArr[i])) : "";
      return fallback;
    });
    repsMap[ex.name] = (ex.sets || []).map((s, i) => {
      const typed = getSetLoggedRepsString(s);
      if (typed !== "") {
        return typed;
      }
      const fallback =
        oldRepsArr[i] != null && String(oldRepsArr[i]).trim() !== "" ? sanitizeRepsInput(String(oldRepsArr[i])) : "";
      return fallback;
    });
  }
  state.lastWeights[presetId] = map;
  state.lastReps[presetId] = repsMap;
}

/**
 * Pesos de referência por série: último treino **concluído** (histórico) desta ficha;
 * se ainda não houver, usa `lastWeights` guardados na sessão anterior.
 * Serve só para placeholder / lembrete — não altera `s.kg` no estado.
 * @param {string | null} presetId
 * @param {string} exerciseName
 * @returns {string[]}
 */
function getReferenceKgStrings(presetId, exerciseName, sets) {
  if (!presetId || !exerciseName) {
    return [];
  }
  for (const h of state.history) {
    if (!h || h.sourcePresetId !== presetId) {
      continue;
    }
    const ex = (h.exercises || []).find((e) => e.name === exerciseName);
    if (ex && Array.isArray(ex.sets)) {
      const fromHistory = ex.sets.map((s) =>
        s.kg == null || String(s.kg).trim() === "" ? "" : sanitizeKgInput(String(s.kg))
      );
      if (fromHistory.some((w) => String(w).trim() !== "")) {
        return fromHistory;
      }
    }
  }
  const byName = state.lastWeights && state.lastWeights[presetId];
  if (byName && typeof byName === "object") {
    const arr = byName[exerciseName];
    if (Array.isArray(arr)) {
      const fromLast = arr.map((w) => (w == null || String(w).trim() === "" ? "" : sanitizeKgInput(String(w))));
      if (fromLast.some((w) => String(w).trim() !== "")) {
        return fromLast;
      }
    }
  }
  if (Array.isArray(sets) && sets.length) {
    return getPresetKgHints(exerciseName, sets);
  }
  return [];
}

/**
 * Reps de referência por série: último treino concluído desta ficha (histórico).
 * @param {string | null} presetId
 * @param {string} exerciseName
 * @returns {string[]}
 */
function getReferenceRepsStrings(presetId, exerciseName) {
  if (!presetId || !exerciseName) {
    return [];
  }
  for (const h of state.history) {
    if (!h || h.sourcePresetId !== presetId) {
      continue;
    }
    const ex = (h.exercises || []).find((e) => e.name === exerciseName);
    if (ex && Array.isArray(ex.sets)) {
      const fromHistory = ex.sets.map((s) => getSetLoggedRepsString(s));
      if (fromHistory.some((w) => String(w).trim() !== "")) {
        return fromHistory;
      }
    }
  }
  const byName = state.lastReps && state.lastReps[presetId];
  if (byName && typeof byName === "object") {
    const arr = byName[exerciseName];
    if (Array.isArray(arr)) {
      const fromLast = arr.map((w) => (w == null || String(w).trim() === "" ? "" : sanitizeRepsInput(String(w))));
      if (fromLast.some((w) => String(w).trim() !== "")) {
        return fromLast;
      }
    }
  }
  return [];
}

/**
 * Mantém chamada ao escolher ficha (antes preenchia kg); agora só referência via placeholder na UI.
 * @param {string} presetId
 * @param {Array<{ name: string, sets: { kg?: string }[] }>} exercises
 */
function applyLastWeightsToExercises(_presetId, _exercises) {
  /* intencionalmente vazio — cargas sugeridas vêm de getReferenceKgStrings + placeholder */
}

function persistState() {
  if (state.session && state.session.sourcePresetId && state.session.exercises && state.session.exercises.length) {
    recordLastWeightsFromSession(state.session.sourcePresetId, state.session.exercises);
  }
  try {
    localStorage.setItem(STORAGE, JSON.stringify(state));
  } catch (e) {
    console.warn("localStorage", e);
    if (e && (e.name === "QuotaExceededError" || (e instanceof DOMException && e.code === 22))) {
      showToast("Não foi possível guardar: armazenamento cheio. Tente apagar o histórico no Safari (dados do site) ou ficheiros no aparelho.", { variant: "error" });
    } else {
      showToast("Não foi possível guardar. Tente de novo.", { variant: "error" });
    }
  }
}

/** Evita JSON.stringify + dispositivo a cada tecla (no iPhone bloqueia o teclado e “fecha” o input). */
const PERSIST_INPUT_MS = 500;
let persistDebounce = null;

function schedulePersist() {
  clearTimeout(persistDebounce);
  persistDebounce = setTimeout(() => {
    persistDebounce = null;
    persistState();
  }, PERSIST_INPUT_MS);
}

/** Grava já (cancela debounce do teclado) — usar antes de render ou ao sair. */
function flushPendingPersist() {
  if (persistDebounce !== null) {
    clearTimeout(persistDebounce);
    persistDebounce = null;
  }
  persistState();
}

/** Grava tudo e redesenha. */
function save() {
  flushPendingPersist();
  render();
}

function uid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return "e-" + globalThis.crypto.randomUUID();
  }
  return "e-" + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
}

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function formatDayLabel() {
  return new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
}

/** @param {number} s */
function formatRestSec(s) {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m > 0 && r > 0) return `${m}'${String(r).padStart(2, "0")}"`;
  if (m > 0) return `${m}'`;
  if (r > 0) return `${r}"`;
  return "0\"";
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

const TOAST_MS = 5200;
let toastTimeoutId = null;

/**
 * @param {string} msg
 * @param {{ variant?: "info" | "success" | "error" | "warning" }} [options]
 */
function showToast(msg, options) {
  const o = options || {};
  const variant = o.variant || "info";
  const host = document.getElementById("toast-host");
  if (!host) {
    return;
  }
  clearTimeout(toastTimeoutId);
  host.textContent = msg;
  host.className = "toast" + (variant && variant !== "info" ? ` toast--${variant}` : " toast--info");
  host.hidden = false;
  toastTimeoutId = window.setTimeout(() => {
    host.hidden = true;
    host.textContent = "";
    host.className = "toast";
  }, TOAST_MS);
}

let lastFocusBeforeHistoryModal = null;

/** @param {string} dayKey */
function formatHistoryDetailTitle(dayKey) {
  const date = new Date(dayKey + "T12:00:00");
  return date.toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** @param {{ dayKey?: string, presetLabel?: string, exercises?: Array<{ name?: string, note?: string, sets?: Array<{ reps?: unknown, kg?: unknown }> }> }} entry */
function openHistoryDetailForEntry(entry) {
  const modal = document.getElementById("history-modal");
  const body = document.getElementById("history-modal-body");
  const titleEl = document.getElementById("history-modal-title");
  if (!modal || !body || !titleEl) {
    return;
  }
  lastFocusBeforeHistoryModal = document.activeElement;

  const dayKey = entry && typeof entry.dayKey === "string" ? entry.dayKey : "";
  titleEl.textContent = dayKey ? `Treino · ${formatHistoryDetailTitle(dayKey)}` : "Detalhe do treino";

  body.replaceChildren();
  const root = document.createElement("div");
  root.className = "history-detail";

  const meta = document.createElement("div");
  meta.className = "history-detail__meta";
  const chip = document.createElement("span");
  const presetRaw = entry && entry.presetLabel != null ? String(entry.presetLabel).trim() : "";
  const hasPreset = !!presetRaw;
  chip.className = hasPreset ? "history-detail__chip" : "history-detail__chip history-detail__chip--muted";
  chip.textContent = hasPreset ? presetRaw : "Ficha não associada";
  const when = document.createElement("p");
  when.className = "history-detail__when";
  when.textContent = dayKey ? formatHistoryCardDate(dayKey) : "—";
  meta.appendChild(chip);
  meta.appendChild(when);
  root.appendChild(meta);

  const summaryWrap = document.createElement("div");
  summaryWrap.className = "history-detail__summary";
  summaryWrap.innerHTML = buildWorkoutSummaryStatsHtml(getWorkoutSummaryFromHistoryEntry(entry));
  root.appendChild(summaryWrap);

  const exercises = entry && Array.isArray(entry.exercises) ? entry.exercises : [];
  const list = document.createElement("div");
  list.className = "history-detail__exercises";

  if (!exercises.length) {
    const empty = document.createElement("p");
    empty.className = "history-detail__empty";
    empty.textContent = "Nenhum exercício registrado neste treino.";
    list.appendChild(empty);
  } else {
    exercises.forEach((ex, idx) => {
      enforceExerciseSetPlan(ex);
      const sec = document.createElement("section");
      sec.className = "history-detail-ex";

      const h = document.createElement("h3");
      h.className = "history-detail-ex__title";
      const name = ex && ex.name != null ? String(ex.name) : "—";
      h.textContent = `${String(idx + 1).padStart(2, "0")} · ${name}`;
      sec.appendChild(h);

      const planSummary = formatExercisePlanSummary(ex);
      if (planSummary) {
        const plan = document.createElement("p");
        plan.className = "history-detail-ex__plan";
        plan.textContent = planSummary;
        sec.appendChild(plan);
      }

      const noteText = ex && ex.note != null ? String(ex.note).trim() : "";
      if (noteText) {
        const note = document.createElement("p");
        note.className = "history-detail-ex__note";
        note.textContent = noteText;
        sec.appendChild(note);
      }

      const grid = document.createElement("div");
      grid.className = "history-detail-grid";
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", `Séries de ${name}`);

      const head = document.createElement("div");
      head.className = "history-detail-grid__head";
      head.setAttribute("aria-hidden", "true");
      const hS = document.createElement("span");
      hS.textContent = "S";
      const hR = document.createElement("span");
      hR.textContent = "Reps";
      const hK = document.createElement("span");
      hK.textContent = "Kg";
      head.appendChild(hS);
      head.appendChild(hR);
      head.appendChild(hK);
      grid.appendChild(head);

      const sets = ex && Array.isArray(ex.sets) ? ex.sets : [];
      sets.forEach((s, j) => {
        const row = document.createElement("div");
        const kind = s && s.kind === "P" ? "P" : "V";
        row.className = `history-detail-grid__row history-detail-grid__row--${kind === "P" ? "prep" : "valid"}`;

        const idxCell = document.createElement("span");
        idxCell.className = `history-detail-grid__idx history-detail-grid__idx--${kind.toLowerCase()}`;
        idxCell.textContent = setKindLabel(s, j, ex);

        const repsCell = document.createElement("span");
        repsCell.className = "history-detail-grid__reps";
        repsCell.textContent = formatLoggedSetRepsDisplay(s);

        const kgCell = document.createElement("span");
        kgCell.className = "history-detail-grid__kg";
        const rawKg = s && s.kg !== "" && s.kg != null ? String(s.kg) : "";
        kgCell.textContent = rawKg === "" ? "—" : sanitizeKgInput(rawKg) || "—";

        row.appendChild(idxCell);
        row.appendChild(repsCell);
        row.appendChild(kgCell);
        grid.appendChild(row);
      });

      sec.appendChild(grid);
      list.appendChild(sec);
    });
  }

  root.appendChild(list);
  body.appendChild(root);

  modal.hidden = false;
  document.body.classList.add("modal-open");
  document.getElementById("history-modal-close")?.focus();
}

function closeHistoryDetailModal() {
  const modal = document.getElementById("history-modal");
  const body = document.getElementById("history-modal-body");
  if (!modal) {
    return;
  }
  modal.hidden = true;
  document.body.classList.remove("modal-open");
  if (body) {
    body.replaceChildren();
  }
  const f = lastFocusBeforeHistoryModal;
  lastFocusBeforeHistoryModal = null;
  if (f && f.focus) {
    try {
      f.focus();
    } catch {
      /* ignore */
    }
  }
}

function initHistoryModal() {
  const m = document.getElementById("history-modal");
  if (!m) {
    return;
  }
  m.addEventListener("click", (e) => {
    const raw = e.target;
    if (!raw) {
      return;
    }
    const el = raw instanceof Element ? raw : raw.parentElement;
    if (!el) {
      return;
    }
    if (el === m || el.hasAttribute("data-modal-close") || el.closest("[data-modal-close]")) {
      e.preventDefault();
      closeHistoryDetailModal();
    }
  });
}

let lastFocusBeforeConfirmModal = null;
/** @type {((value: boolean) => void) | null} */
let confirmResolve = null;

function closeConfirmModal(result) {
  const modal = document.getElementById("confirm-modal");
  if (modal && !modal.hidden) {
    modal.hidden = true;
    document.body.classList.remove("modal-open");
  }
  const r = confirmResolve;
  confirmResolve = null;
  if (r) {
    r(!!result);
  }
  const f = lastFocusBeforeConfirmModal;
  lastFocusBeforeConfirmModal = null;
  if (f && typeof f.focus === "function") {
    try {
      f.focus();
    } catch {
      /* ignore */
    }
  }
}

/**
 * @param {{ title: string, message: string, confirmLabel?: string, cancelLabel?: string }} opts
 * @returns {Promise<boolean>}
 */
function openConfirm(opts) {
  return new Promise((resolve) => {
    const modal = document.getElementById("confirm-modal");
    const titleEl = document.getElementById("confirm-modal-title");
    const bodyEl = document.getElementById("confirm-modal-body");
    const okBtn = document.getElementById("btn-confirm-ok");
    const cancelBtn = document.getElementById("btn-confirm-cancel");
    if (!modal || !titleEl || !bodyEl || !okBtn || !cancelBtn) {
      resolve(false);
      return;
    }
    lastFocusBeforeConfirmModal = document.activeElement;
    confirmResolve = resolve;
    titleEl.textContent = opts.title;
    bodyEl.textContent = opts.message;
    okBtn.textContent = opts.confirmLabel || "OK";
    cancelBtn.textContent = opts.cancelLabel || "Cancelar";
    modal.hidden = false;
    document.body.classList.add("modal-open");
    cancelBtn.focus();
  });
}

function initConfirmModal() {
  const modal = document.getElementById("confirm-modal");
  if (!modal) {
    return;
  }
  modal.addEventListener("click", (e) => {
    const raw = e.target;
    if (!raw || !(raw instanceof Element)) {
      return;
    }
    const t = raw;
    if (t.id === "btn-confirm-ok") {
      e.preventDefault();
      closeConfirmModal(true);
      return;
    }
    if (t.id === "btn-confirm-cancel") {
      e.preventDefault();
      closeConfirmModal(false);
      return;
    }
    if (t.hasAttribute("data-confirm-dismiss") || t.closest("[data-confirm-dismiss]")) {
      e.preventDefault();
      closeConfirmModal(false);
    }
  });
}

function initGlobalEscape() {
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") {
      return;
    }
    const pm = document.getElementById("preset-modal");
    if (pm && !pm.hidden) {
      e.preventDefault();
      closePresetSheet();
      return;
    }
    const cm = document.getElementById("confirm-modal");
    if (cm && !cm.hidden) {
      e.preventDefault();
      closeConfirmModal(false);
      return;
    }
    const m = document.getElementById("history-modal");
    if (m && !m.hidden) {
      e.preventDefault();
      closeHistoryDetailModal();
      return;
    }
    const sm = document.getElementById("summary-modal");
    if (sm && !sm.hidden) {
      e.preventDefault();
      closeWorkoutSummaryModal();
    }
  });
}

function showUpdateBanner() {
  const ub = document.getElementById("update-banner");
  if (!ub) {
    return;
  }
  ub.hidden = false;
  document.body.classList.add("has-update-banner");
}

function initUpdateReload() {
  const btn = document.getElementById("btn-update-reload");
  if (btn) {
    btn.addEventListener("click", () => {
      location.reload();
    });
  }
}

function formatRepsDisplay(reps) {
  if (reps == null || reps === "") {
    return "\u2014";
  }
  if (reps === 0) {
    return "\u2014";
  }
  return String(reps);
}

/** @param {{ kind?: string, reps?: number, repsMin?: number | null, repsMax?: number | null }} set */
function formatSetRepsDisplay(set) {
  if (!set) {
    return "\u2014";
  }
  if (set.kind === "P") {
    return formatRepsDisplay(set.reps);
  }
  const min = set.repsMin != null ? set.repsMin : set.reps;
  const max = set.repsMax != null ? set.repsMax : set.reps;
  if (min == null || min === "" || min === 0) {
    return "\u2014";
  }
  if (max != null && max !== min) {
    return `${min}\u2013${max}`;
  }
  return String(min);
}

/** Meta de reps do plano (rotulo acima do input). */
function formatSetPlanRepsHint(set) {
  const label = formatSetRepsDisplay(set);
  if (!label || label === "\u2014") {
    return "";
  }
  return `meta ${label}`;
}

/** Reps registadas ou meta do plano (historico). */
function formatLoggedSetRepsDisplay(set) {
  const logged = getSetLoggedRepsString(set);
  if (logged) {
    return logged;
  }
  return formatSetRepsDisplay(set);
}

/** @param {{ nPrep?: number, nValid?: number, maxSets?: number, sets?: object[] }} ex */
function enforceExerciseSetPlan(ex) {
  if (!ex || !Array.isArray(ex.sets)) {
    return;
  }
  const dropCount =
    ex.technique && ex.technique.type === "dropset" ? ex.technique.drops || 0 : 0;
  const max =
    ex.maxSets != null
      ? ex.maxSets
      : (ex.nPrep != null ? ex.nPrep : 0) + (ex.nValid != null ? ex.nValid : ex.sets.length) + dropCount;
  if (ex.sets.length > max) {
    ex.sets = ex.sets.slice(0, max);
  }
  let p = 0;
  let v = 0;
  for (const s of ex.sets) {
    if (s.isCardio) {
      continue;
    }
    if (s.drop) {
      s.kind = "V";
      continue;
    }
    if (s.kind === "P") {
      p++;
      s.repsMin = null;
      s.repsMax = null;
    } else if (s.kind === "V") {
      v++;
    } else {
      const nPrep = ex.nPrep != null ? ex.nPrep : 0;
      s.kind = p < nPrep ? "P" : "V";
      if (s.kind === "P") {
        p++;
        s.repsMin = null;
        s.repsMax = null;
      } else {
        v++;
      }
    }
  }
}

/** @param {{ nPrep?: number, nValid?: number }} ex */
function formatExercisePlanSummary(ex) {
  const nP = ex.nPrep != null ? ex.nPrep : 0;
  const nV = ex.nValid != null ? ex.nValid : 0;
  if (!nP && !nV) {
    return "";
  }
  const parts = [];
  if (nP) {
    parts.push(nP === 1 ? "1 preparat\u00f3ria" : `${nP} preparat\u00f3rias`);
  }
  if (nV) {
    parts.push(nV === 1 ? "1 v\u00e1lida" : `${nV} v\u00e1lidas`);
  }
  const firstValid = (ex.sets || []).find((s) => s.kind === "V");
  let repsPart = "";
  if (firstValid) {
    const label = formatSetRepsDisplay(firstValid);
    if (label && label !== "\u2014") {
      repsPart = ` \u00b7 ${label} reps nas v\u00e1lidas`;
    }
  }
  return parts.join(" + ") + repsPart;
}

function setKindLabel(set, setIndex, ex) {
  const kind = set && set.kind === "P" ? "P" : "V";
  let n = 0;
  const sets = ex && ex.sets ? ex.sets : [];
  for (let i = 0; i <= setIndex; i++) {
    const s = sets[i];
    if (s && s.drop) {
      continue;
    }
    const k = s && s.kind === "P" ? "P" : "V";
    if (k === kind) {
      n++;
    }
  }
  let label = `${kind}${n}`;
  if (set && set.drop) {
    label += "\u2193".repeat(set.drop);
  }
  return label;
}

const TECHNIQUE_LABELS = {
  "tri-set": "Tri-set",
  "bi-set": "Bi-set",
  superset: "Super-série",
  dropset: "Drop-set",
  cardio: "Cardio",
};

function isCardioExercise(ex) {
  return !!(ex && ex.technique && ex.technique.type === "cardio");
}

function isGroupedTechnique(type) {
  return type === "tri-set" || type === "bi-set" || type === "superset";
}

/** @param {object[]} list */
function buildRenderSegments(list) {
  /** @type {Array<{ kind: "single", exercise: object, globalIndex: number } | { kind: "group", type: string, groupId: string, exercises: { ex: object, globalIndex: number }[], technique: object }>} */
  const segments = [];
  let i = 0;
  while (i < list.length) {
    const ex = list[i];
    const tech = ex.technique;
    if (tech && tech.groupId && isGroupedTechnique(tech.type)) {
      const exercises = [];
      const groupId = tech.groupId;
      const type = tech.type;
      while (i < list.length && list[i].technique && list[i].technique.groupId === groupId) {
        exercises.push({ ex: list[i], globalIndex: i });
        i++;
      }
      segments.push({ kind: "group", type, groupId, exercises, technique: exercises[0].ex.technique });
    } else {
      segments.push({ kind: "single", exercise: ex, globalIndex: i });
      i++;
    }
  }
  return segments;
}

function techniqueBadgeClass(type) {
  return `technique-group__type technique-group__type--${String(type).replace(/[^a-z0-9]/gi, "-")}`;
}

/** @param {object} technique */
function formatTechniqueGroupStats(technique) {
  const parts = [];
  if (technique.block != null && technique.block > 1) {
    parts.push(`Bloco ${technique.block}`);
  }
  if (technique.rounds != null) {
    parts.push(`${technique.rounds}\u00d7`);
  }
  if (technique.restAfterSec != null) {
    parts.push(`descanso ${formatRestSec(technique.restAfterSec)}`);
  }
  return parts.join(" \u00b7 ");
}

function renderRestButton(sec, opts) {
  const o = opts || {};
  const blockClass = o.blockRest ? " btn-rest--block" : "";
  const label = o.blockRest
    ? `${formatRestSec(sec)} \u2014 fim do bloco`
    : `Descanso ${formatRestSec(sec)}`;
  return `<button type="button" class="btn btn-rest${blockClass}" data-rest-sec="${sec}" aria-label="Iniciar timer de descanso de ${escapeHtml(
    formatRestSec(sec)
  )}"><span class="btn-rest__ico" aria-hidden="true">\u23f1</span> ${escapeHtml(label)}</button>`;
}

function isExerciseFullyDone(ex) {
  if (isCardioExercise(ex)) {
    const s = ex.sets && ex.sets[0];
    return !!(s && s.done);
  }
  return (ex.sets || []).every((s) => s.done);
}

/**
 * @param {object} ex
 * @param {{ globalIndex: number, isCurrent: boolean, inGroup?: boolean, showRest?: boolean, stepNum?: number, stepTotal?: number }} opts
 */
function renderExerciseCard(ex, opts) {
  enforceExerciseSetPlan(ex);
  const { globalIndex, isCurrent, inGroup, showRest, stepNum, stepTotal } = opts;
  const planSummary = formatExercisePlanSummary(ex);
  const planBlock = planSummary ? `<p class="exercise-plan-summary">${escapeHtml(planSummary)}</p>` : "";
  const noteBlock = ex.note ? `<p class="exercise-note">${escapeHtml(ex.note)}</p>` : "";
  const dropStrip =
    ex.technique && ex.technique.type === "dropset"
      ? `<p class="technique-strip technique-strip--drop">Drop-set \u00b7 ${ex.technique.drops || 2} quedas na \u00faltima v\u00e1lida</p>`
      : "";
  const indexLabel =
    inGroup && stepNum != null ? String(stepNum) : String(globalIndex + 1).padStart(2, "0");
  const stepKicker =
    inGroup && stepNum != null && stepTotal != null
      ? `<span class="exercise-card__kicker">Passo ${stepNum} de ${stepTotal}</span>`
      : "";
  const restBtn =
    showRest !== false && ex.suggestedRestSec != null
      ? renderRestButton(ex.suggestedRestSec)
      : "";
  const inGroupClass = inGroup ? " exercise-card--in-group" : "";
  const card = el(`
    <article class="exercise-card${inGroupClass}${isCurrent ? " exercise-card--current" : ""}" data-id="${ex.id}" data-global-index="${globalIndex}" ${
      isCurrent ? 'aria-current="true"' : ""
    }>
      <div class="exercise-card__top">
        <span class="exercise-card__index" aria-hidden="true">${escapeHtml(indexLabel)}</span>
        <div class="exercise-card__title">
          ${stepKicker}
          <h3 class="exercise-card__name">${escapeHtml(ex.name)}</h3>
        </div>
      </div>
      ${dropStrip}
      ${planBlock}
      ${noteBlock}
      ${restBtn}
      <div class="set-table" data-sets>
        <div class="set-table__head" aria-hidden="true">
          <span title="Preparat\u00f3ria ou v\u00e1lida">S</span>
          <span title="Meta do plano (acima) e reps feitas">Reps</span>
          <span>Carga (kg)</span>
          <span class="set-table__head-ok" title="S\u00e9rie conclu\u00edda">\u2713</span>
        </div>
      </div>
    </article>
  `);
  const setsWrap = card.querySelector("[data-sets]");
  const refArr = getReferenceKgStrings(state.session.sourcePresetId, ex.name, ex.sets);
  const refRepsArr = getReferenceRepsStrings(state.session.sourcePresetId, ex.name);
  ex.sets.forEach((row, i) => {
    const refHint = refArr[i] != null && String(refArr[i]).trim() !== "" ? refArr[i] : "";
    const refRepsHint = refRepsArr[i] != null && String(refRepsArr[i]).trim() !== "" ? refRepsArr[i] : "";
    setsWrap.appendChild(setRowTemplate(ex.id, i, row, row.done, refHint, refRepsHint, ex));
  });
  card.addEventListener("input", onSetInput);
  card.addEventListener("change", onSetChange);
  return card;
}

/**
 * @param {object} ex
 * @param {{ globalIndex: number, isCurrent: boolean }} opts
 */
function renderCardioCard(ex, opts) {
  const { globalIndex, isCurrent } = opts;
  const tech = ex.technique || {};
  const dur =
    tech.durationMin != null && tech.durationMax != null
      ? `${tech.durationMin}\u2013${tech.durationMax} min`
      : "\u2014";
  const zone = tech.zone ? `<p class="cardio-card__zone">${escapeHtml(tech.zone)}</p>` : "";
  const noteBlock = ex.note ? `<p class="exercise-note">${escapeHtml(ex.note)}</p>` : "";
  const defaultSec = Math.round(((tech.durationMin || 20) + (tech.durationMax || tech.durationMin || 20)) / 2) * 60;
  const done = ex.sets && ex.sets[0] && ex.sets[0].done;
  const card = el(`
    <article class="cardio-card exercise-card${isCurrent ? " exercise-card--current" : ""}" data-id="${ex.id}" data-global-index="${globalIndex}" ${
      isCurrent ? 'aria-current="true"' : ""
    }>
      <div class="cardio-card__head">
        <span class="technique-group__type technique-group__type--cardio">Cardio</span>
        <span class="cardio-card__duration">${escapeHtml(dur)}</span>
      </div>
      <h3 class="cardio-card__name">${escapeHtml(ex.name)}</h3>
      ${zone}
      ${noteBlock}
      <div class="cardio-card__actions">
        <button type="button" class="btn btn-cardio-timer" data-cardio-sec="${defaultSec}" aria-label="Iniciar cron\u00f4metro de cardio">
          Iniciar ${Math.round(defaultSec / 60)} min
        </button>
        <label class="cardio-card__done">
          <input type="checkbox" class="cardio-done" data-ex-id="${ex.id}" ${done ? "checked" : ""} />
          <span>Conclu\u00eddo</span>
        </label>
      </div>
    </article>
  `);
  const cb = card.querySelector(".cardio-done");
  if (cb) {
    cb.addEventListener("change", onCardioDoneChange);
  }
  return card;
}

function onCardioDoneChange(e) {
  const t = e.target;
  if (!t || !t.classList.contains("cardio-done")) {
    return;
  }
  const eid = t.getAttribute("data-ex-id");
  const ex = state.session.exercises.find((x) => x.id === eid);
  if (!ex || !ex.sets || !ex.sets[0]) {
    return;
  }
  const prevCurrent = getCurrentExerciseIndex(state.session.exercises);
  ex.sets[0].done = t.checked;
  flushPendingPersist();
  persistState();
  const newCurrent = getCurrentExerciseIndex(state.session.exercises);
  if (!syncExerciseListFromState()) {
    render();
    return;
  }
  if (newCurrent !== prevCurrent) {
    announceCurrentExercise(newCurrent);
    if (newCurrent >= 0) {
      scrollCurrentExerciseIntoView();
    }
  }
}

/**
 * @param {{ kind: "group", type: string, exercises: { ex: object, globalIndex: number }[], technique: object }} segment
 * @param {number} currentIdx
 */
function renderTechniqueGroup(segment, currentIdx) {
  const { type, exercises, technique } = segment;
  const stats = formatTechniqueGroupStats(technique);
  const wrapper = el(
    `<div class="technique-group technique-group--${escapeHtml(type.replace(/[^a-z0-9]/gi, "-"))}" data-group-id="${escapeHtml(
      segment.groupId || ""
    )}">
      <div class="technique-group__bar">
        <span class="${techniqueBadgeClass(type)}">${escapeHtml(TECHNIQUE_LABELS[type] || type)}</span>
        ${stats ? `<span class="technique-group__stats">${escapeHtml(stats)}</span>` : ""}
      </div>
      <div class="technique-group__steps"></div>
    </div>`
  );
  const stepsWrap = wrapper.querySelector(".technique-group__steps");
  exercises.forEach((item) => {
    const tech = item.ex.technique || {};
    const card = renderExerciseCard(item.ex, {
      globalIndex: item.globalIndex,
      isCurrent: item.globalIndex === currentIdx,
      inGroup: true,
      showRest: false,
      stepNum: tech.step,
      stepTotal: tech.steps,
    });
    stepsWrap.appendChild(card);
  });
  const restSec = technique.restAfterSec != null ? technique.restAfterSec : REST_COMPOUND_FALLBACK;
  const foot = el(`<div class="technique-group__foot"></div>`);
  foot.innerHTML = renderRestButton(restSec, { blockRest: true });
  wrapper.appendChild(foot);
  return wrapper;
}

const REST_COMPOUND_FALLBACK = 90;

function findNextInGroup(ex) {
  const tech = ex.technique;
  if (!tech || !tech.groupId || !isGroupedTechnique(tech.type)) {
    return null;
  }
  const list = state.session.exercises;
  const idx = list.findIndex((x) => x.id === ex.id);
  if (idx < 0 || tech.step >= tech.steps) {
    return null;
  }
  const next = list[idx + 1];
  if (next && next.technique && next.technique.groupId === tech.groupId && next.technique.step === tech.step + 1) {
    return next;
  }
  return null;
}

function getGroupRestSec(ex) {
  const tech = ex.technique;
  if (!tech || !tech.groupId) {
    return ex.suggestedRestSec;
  }
  const list = state.session.exercises;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.technique && e.technique.groupId === tech.groupId) {
      return e.technique.restAfterSec != null ? e.technique.restAfterSec : ex.suggestedRestSec;
    }
  }
  return ex.suggestedRestSec;
}

function handleSetCompletionFlow(ex, sidx, checked) {
  if (!checked || !ex.sets || !ex.sets[sidx]) {
    return;
  }
  const allDone = isExerciseFullyDone(ex);
  if (!allDone) {
    return;
  }
  const next = findNextInGroup(ex);
  if (next) {
    showToast(`Pr\u00f3ximo: ${next.name} \u2014 sem descanso`, { variant: "info" });
    return;
  }
  const tech = ex.technique;
  if (tech && tech.groupId && isGroupedTechnique(tech.type) && tech.step === tech.steps) {
    const rest = getGroupRestSec(ex);
    if (rest != null && rest > 0) {
      showToast(`Bloco conclu\u00eddo \u2014 descanso ${formatRestSec(rest)}`, { variant: "success" });
      void primeAudioForTimer().then(() => startCountdown(rest));
    }
  }
}

function setRowTemplate(exerciseId, idx, set, done, refKgHint, refRepsHint, ex) {
  const planRepsHint = formatSetPlanRepsHint(set);
  const kind = set && set.kind === "P" ? "P" : "V";
  const kindLabel = setKindLabel(set, idx, ex);
  const kindHuman = kind === "P" ? "preparat\u00f3ria" : "v\u00e1lida";
  const repsAria =
    planRepsHint !== ""
      ? `${planRepsHint.replace(/^meta /, "meta de ")} repeticoes`
      : "sem meta numerica";
  const doneClass = done ? " set-table__row--done" : "";
  const kindClass = kind === "P" ? " set-table__row--prep" : " set-table__row--valid";
  const dropClass = set && set.drop ? " set-table__row--drop" : "";
  const kgVal = set.kg == null || set.kg === "" ? "" : escapeHtml(sanitizeKgInput(String(set.kg)));
  const repsVal =
    set.actualReps == null || String(set.actualReps).trim() === ""
      ? ""
      : escapeHtml(sanitizeRepsInput(String(set.actualReps)));
  const refKg = refKgHint && String(refKgHint).trim() !== "" ? sanitizeKgInput(String(refKgHint)) : "";
  const kgPlaceholder = refKg ? `Ref.: ${escapeHtml(refKg)}` : "\u2014";
  const refReps = refRepsHint && String(refRepsHint).trim() !== "" ? sanitizeRepsInput(String(refRepsHint)) : "";
  const repsPlaceholder = refReps ? `Ref.: ${escapeHtml(refReps)}` : "\u2014";
  const ariaKg =
    refKg && (!kgVal || kgVal === "")
      ? `Carga (kg), s\u00e9rie ${kindLabel} ${kindHuman}. Refer\u00eancia: ${refKg} quilos.`
      : `Carga (kg), s\u00e9rie ${kindLabel} ${kindHuman}`;
  const titleKg = refKg ? `Refer\u00eancia: ${refKg} kg. Apenas n\u00fameros e v\u00edrgula.` : "Apenas n\u00fameros e v\u00edrgula.";
  const ariaReps =
    refReps && (!repsVal || repsVal === "")
      ? `Reps feitas, s\u00e9rie ${kindLabel} ${kindHuman}. Refer\u00eancia: ${refReps} repeticoes.`
      : `Reps feitas, s\u00e9rie ${kindLabel} ${kindHuman}`;
  const titleReps = refReps
    ? `Refer\u00eancia: ${refReps} reps. ${planRepsHint || "Apenas numeros."}`
    : planRepsHint || "Apenas numeros.";
  const planHtml = planRepsHint
    ? `<span class="set-reps-plan" aria-hidden="true">${escapeHtml(planRepsHint)}</span>`
    : "";
  return el(`
    <div class="set-row set-table__row${doneClass}${kindClass}${dropClass}" data-ex-id="${exerciseId}" data-set-idx="${idx}">
      <span class="set-idx set-idx--${kind.toLowerCase()}" aria-label="S\u00e9rie ${kindLabel} ${kindHuman}" title="${kind === "P" ? "Preparat\u00f3ria" : "V\u00e1lida"}">${kindLabel}</span>
      <div class="set-reps-cell">
        ${planHtml}
        <input type="text" name="reps" inputmode="numeric" pattern="[0-9]*" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="${repsPlaceholder}" value="${repsVal}" class="set-reps" aria-label="${escapeHtml(ariaReps)}" title="${escapeHtml(titleReps)}" />
      </div>
      <input type="text" name="kg" inputmode="decimal" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="${kgPlaceholder}" value="${kgVal}" class="set-kg" aria-label="${escapeHtml(ariaKg)}" title="${escapeHtml(titleKg)}" />
      <label class="set-ok-label" title="Marcar s\u00e9rie conclu\u00edda">
        <input type="checkbox" name="done" class="set-done" aria-label="S\u00e9rie ${kindLabel} conclu\u00edda" ${done ? "checked" : ""} />
      </label>
    </div>
  `);
}

/** Índice do 1.º exercício ainda com série por marcar (foco de treino). -1 = todos concluídos. */
function getCurrentExerciseIndex(list) {
  for (let i = 0; i < list.length; i++) {
    const sets = list[i].sets || [];
    if (sets.some((s) => !s.done)) {
      return i;
    }
  }
  return -1;
}

/**
 * Atualiza classes e checkboxes sem recriar a lista (evita perder foco/scroll no iPhone).
 * @returns {boolean} false se a estrutura do DOM não bater com o estado — aí convém `render()` completo.
 */
function syncExerciseListFromState() {
  const root = document.getElementById("exercise-list");
  const list = state.session.exercises;
  if (!root || !list) {
    return false;
  }
  const cards = root.querySelectorAll(".exercise-card, .cardio-card");
  if (cards.length !== list.length) {
    return false;
  }
  for (let i = 0; i < list.length; i++) {
    const card = cards[i];
    const ex = list[i];
    if (card.getAttribute("data-id") !== ex.id) {
      return false;
    }
    if (isCardioExercise(ex)) {
      const cb = card.querySelector(".cardio-done");
      const done = !!(ex.sets && ex.sets[0] && ex.sets[0].done);
      if (cb) {
        cb.checked = done;
      }
      continue;
    }
    if (!ex.sets || !ex.sets.length) {
      return false;
    }
    const rows = card.querySelectorAll(".set-row");
    if (rows.length !== ex.sets.length) {
      return false;
    }
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      const done = !!ex.sets[j].done;
      row.classList.toggle("set-table__row--done", done);
      const cb = row.querySelector("input.set-done");
      if (cb) {
        cb.checked = done;
      }
    }
  }
  const currentIdx = getCurrentExerciseIndex(list);
  cards.forEach((card) => {
    const gi = parseInt(card.getAttribute("data-global-index"), 10);
    const isCurrent = gi === currentIdx;
    card.classList.toggle("exercise-card--current", isCurrent);
    if (isCurrent) {
      card.setAttribute("aria-current", "true");
    } else {
      card.removeAttribute("aria-current");
    }
  });
  const hint = document.getElementById("ex-hint");
  if (hint) {
    hint.hidden = list.length === 0 || currentIdx < 0;
  }
  return true;
}

function scrollCurrentExerciseIntoView() {
  const card = document.querySelector(".exercise-card--current");
  if (!card) {
    return;
  }
  let smooth = true;
  try {
    smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    smooth = true;
  }
  card.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
}

let exerciseLiveClearId = null;

/** Anuncia mudança do exercício “atual” (VoiceOver). */
function announceCurrentExercise(newIdx) {
  const live = document.getElementById("exercise-live");
  if (!live) {
    return;
  }
  if (exerciseLiveClearId != null) {
    clearTimeout(exerciseLiveClearId);
    exerciseLiveClearId = null;
  }
  const list = state.session.exercises;
  if (newIdx < 0) {
    live.textContent = "Treino: todos os exercícios estão concluídos.";
  } else {
    const ex = list[newIdx];
    live.textContent = ex ? `Agora: ${ex.name}.` : "";
  }
  exerciseLiveClearId = window.setTimeout(() => {
    live.textContent = "";
    exerciseLiveClearId = null;
  }, 3500);
}

function onSetInput(e) {
  const t = e.target;
  if (t.name !== "kg" && t.name !== "reps") {
    return;
  }
  const row = t.closest(".set-row");
  if (!row) {
    return;
  }
  const eid = row.getAttribute("data-ex-id");
  const sidx = parseInt(row.getAttribute("data-set-idx"), 10);
  const ex = state.session.exercises.find((x) => x.id === eid);
  if (!ex || !ex.sets || !ex.sets[sidx]) {
    return;
  }
  if (t.name === "kg") {
    const v = sanitizeKgInput(t.value);
    if (t.value !== v) {
      t.value = v;
    }
    ex.sets[sidx].kg = v;
  } else {
    const v = sanitizeRepsInput(t.value);
    if (t.value !== v) {
      t.value = v;
    }
    ex.sets[sidx].actualReps = v;
  }
  schedulePersist();
}

function onSetChange(e) {
  if (e.target.name !== "done") return;
  const row = e.target.closest(".set-row");
  if (!row) return;
  const eid = row.getAttribute("data-ex-id");
  const sidx = parseInt(row.getAttribute("data-set-idx"), 10);
  const ex = state.session.exercises.find((x) => x.id === eid);
  if (!(ex && ex.sets && ex.sets[sidx])) {
    return;
  }
  const prevCurrent = getCurrentExerciseIndex(state.session.exercises);
  ex.sets[sidx].done = e.target.checked;
  if (e.target.checked) {
    handleSetCompletionFlow(ex, sidx, true);
  }
  const newCurrent = getCurrentExerciseIndex(state.session.exercises);
  flushPendingPersist();
  persistState();
  if (!syncExerciseListFromState()) {
    render();
    return;
  }
  if (newCurrent !== prevCurrent) {
    announceCurrentExercise(newCurrent);
    if (newCurrent >= 0) {
      scrollCurrentExerciseIntoView();
    }
  }
}

function renderExerciseList() {
  const root = document.getElementById("exercise-list");
  const empty = document.getElementById("empty-exercises");
  root.replaceChildren();
  const list = state.session.exercises;
  if (list.length === 0) {
    empty.hidden = false;
    const h0 = document.getElementById("ex-hint");
    if (h0) {
      h0.hidden = true;
    }
    return;
  }
  empty.hidden = true;
  const currentIdx = getCurrentExerciseIndex(list);
  const hint = document.getElementById("ex-hint");
  if (hint) {
    hint.hidden = list.length === 0 || currentIdx < 0;
  }
  const segments = buildRenderSegments(list);
  for (const segment of segments) {
    if (segment.kind === "group") {
      root.appendChild(renderTechniqueGroup(segment, currentIdx));
      continue;
    }
    const ex = segment.exercise;
    const gi = segment.globalIndex;
    if (isCardioExercise(ex)) {
      root.appendChild(renderCardioCard(ex, { globalIndex: gi, isCurrent: gi === currentIdx }));
    } else {
      root.appendChild(
        renderExerciseCard(ex, {
          globalIndex: gi,
          isCurrent: gi === currentIdx,
          showRest: true,
        })
      );
    }
  }
}

function formatHistoryItem(entry) {
  const date = new Date(entry.dayKey + "T12:00:00");
  const when = date.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" });
  const n = entry.exercises.length;
  const label = entry.presetLabel && String(entry.presetLabel).trim() ? `${entry.presetLabel} · ` : "";
  return `${label}${when} — ${n} exercício(s)`;
}

/** Data legível para o cartão do histórico (uma linha). */
function formatHistoryCardDate(dayKey) {
  const date = new Date(dayKey + "T12:00:00");
  return date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Primeiros nomes de exercícios para pré-visualização. */
function historyExercisePreview(exercises, max) {
  const m = max == null ? 3 : max;
  if (!exercises || !exercises.length) {
    return "";
  }
  const parts = exercises.slice(0, m).map((e) => (e && e.name ? String(e.name) : ""));
  const s = parts.filter(Boolean).join(" · ");
  if (!s) {
    return "";
  }
  return exercises.length > m ? `${s}…` : s;
}

function renderHistory() {
  const ul = document.getElementById("history-list");
  const empty = document.getElementById("history-empty");
  ul.replaceChildren();
  if (!state.history.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  state.history.forEach((h, i) => {
    const n = (h.exercises && h.exercises.length) || 0;
    const preview = historyExercisePreview(h.exercises, 3);
    const hasPreset = !!(h.presetLabel && String(h.presetLabel).trim());
    const chipLabel = hasPreset ? escapeHtml(String(h.presetLabel).trim()) : escapeHtml("Ficha não associada");
    const chipClass = hasPreset ? "history-item__chip" : "history-item__chip history-item__chip--muted";
    const previewBlock =
      preview !== ""
        ? `<p class="history-item__preview">${escapeHtml(preview)}</p>`
        : `<p class="history-item__preview history-item__preview--empty">Sem pré-visualização</p>`;
    const li = el(`<li class="history-item">
      <div class="history-item__head">
        <time class="history-item__date" datetime="${escapeHtml(h.dayKey)}">${escapeHtml(formatHistoryCardDate(h.dayKey))}</time>
        <span class="history-item__badge">${n} exercício${n === 1 ? "" : "s"}</span>
      </div>
      <span class="${chipClass}">${chipLabel}</span>
      ${previewBlock}
      <button type="button" class="btn history-item__cta" data-idx="${i}" aria-label="${escapeHtml(formatHistoryItem(h))}. Ver séries e cargas.">Ver treino</button>
    </li>`);
    li.querySelector("button").addEventListener("click", () => {
      openHistoryDetailForEntry(h);
    });
    ul.appendChild(li);
  });
}

function scrollMainToTop() {
  const scroll = document.querySelector("#main-view .main-scroll");
  if (scroll) {
    scroll.scrollTop = 0;
  }
}

function showMain() {
  document.getElementById("main-view").hidden = false;
  document.getElementById("history-view").hidden = true;
  scrollMainToTop();
}

function showHistory() {
  renderHistory();
  document.getElementById("main-view").hidden = true;
  document.getElementById("history-view").hidden = false;
}

/** @type {"workout" | "diet" | "coach"} */
let activeTab = "workout";

function getCoachSnapshot() {
  const exercises = (state.session.exercises || []).map((ex) => ({
    name: ex.name,
    doneSummary: isExerciseFullyDone(ex) ? "marcado concluído" : "",
  }));
  return {
    dayKey: state.session.dayKey,
    presetId: state.session.sourcePresetId,
    exercises,
  };
}

function updateHeaderForTab() {
  const title = document.getElementById("app-section-title");
  const dateWorkout = document.getElementById("date-label");
  const dateDiet = document.getElementById("diet-date-label");
  const histBtn = document.getElementById("btn-history");
  const titles = { workout: "Treino", diet: "Dieta", coach: "Coach" };
  if (title) {
    title.textContent = titles[activeTab] || "Treino";
  }
  if (dateWorkout) {
    dateWorkout.hidden = activeTab !== "workout";
  }
  if (dateDiet) {
    dateDiet.hidden = activeTab !== "diet";
  }
  if (histBtn) {
    histBtn.hidden = activeTab === "coach";
    histBtn.setAttribute(
      "aria-label",
      activeTab === "workout" ? "Abrir histórico de treinos concluídos" : "Abrir histórico da dieta"
    );
  }
}

function setActiveTab(tab) {
  activeTab = tab;
  const workoutPanel = document.getElementById("workout-panel");
  const dietPanel = document.getElementById("diet-panel");
  const coachPanel = document.getElementById("coach-panel");
  const tabWorkout = document.getElementById("tab-workout");
  const tabDiet = document.getElementById("tab-diet");
  const tabCoach = document.getElementById("tab-coach");
  if (workoutPanel) {
    workoutPanel.hidden = tab !== "workout";
  }
  if (dietPanel) {
    dietPanel.hidden = tab !== "diet";
  }
  if (coachPanel) {
    coachPanel.hidden = tab !== "coach";
  }
  if (tabWorkout) {
    tabWorkout.classList.toggle("tab-bar__btn--active", tab === "workout");
    tabWorkout.setAttribute("aria-current", tab === "workout" ? "page" : "false");
  }
  if (tabDiet) {
    tabDiet.classList.toggle("tab-bar__btn--active", tab === "diet");
    tabDiet.setAttribute("aria-current", tab === "diet" ? "page" : "false");
  }
  if (tabCoach) {
    tabCoach.classList.toggle("tab-bar__btn--active", tab === "coach");
    tabCoach.setAttribute("aria-current", tab === "coach" ? "page" : "false");
  }
  updateHeaderForTab();
  if (tab === "workout") {
    showMain();
    render();
  } else if (tab === "diet") {
    showDietMain();
    refreshDietOnShow();
  } else {
    refreshCoachOnShow();
    document.getElementById("coach-input")?.focus();
  }
}

function initAppTabs() {
  document.getElementById("tab-workout")?.addEventListener("click", () => setActiveTab("workout"));
  document.getElementById("tab-diet")?.addEventListener("click", () => setActiveTab("diet"));
  document.getElementById("tab-coach")?.addEventListener("click", () => setActiveTab("coach"));
}

function openHistoryForActiveTab() {
  if (activeTab === "coach") {
    return;
  }
  if (activeTab === "diet") {
    if (isDietHistoryVisible()) {
      showDietMain();
    } else {
      showDietHistory();
    }
    return;
  }
  const historyOpen = document.getElementById("history-view") && !document.getElementById("history-view").hidden;
  if (historyOpen) {
    showMain();
  } else {
    showHistory();
  }
}

function isIosStandalone() {
  return (window.navigator).standalone === true;
}

function installHint() {
  const p = document.getElementById("install-prompt");
  const hide = isIosStandalone() || !/iPhone|iPad|iPod/i.test(navigator.userAgent);
  p.hidden = hide;
  return hide;
}

function initMainActions() {
  document.getElementById("btn-finish").addEventListener("click", async () => {
    if (!state.session.exercises.length) {
      showToast("Não há exercícios no treino de hoje. Escolha um treino na planilha.", { variant: "warning" });
      return;
    }
    const day = state.session.dayKey;
    const alreadyToday = state.history.some((h) => h && h.dayKey === day);
    if (alreadyToday) {
      const whenLabel = new Date(day + "T12:00:00").toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "numeric",
        month: "long",
      });
      const ok = await openConfirm({
        title: "Substituir treino de hoje?",
        message:
          "Já existe um treino concluído neste dia (" +
          whenLabel +
          ") no histórico. Substituir pelo treino de agora? O registo anterior deste dia deixa de aparecer no histórico.",
        confirmLabel: "Substituir",
        cancelLabel: "Cancelar",
      });
      if (!ok) {
        return;
      }
      state.history = state.history.filter((h) => !h || h.dayKey !== day);
    }
    const pid = state.session.sourcePresetId;
    if (pid) {
      recordLastWeightsFromSession(pid, state.session.exercises);
    }
    const presetMeta = pid ? getPresetWorkouts().find((p) => p.id === pid) : null;
    const exercisesSnapshot = JSON.parse(JSON.stringify(state.session.exercises));
    const summaryStats = computeWorkoutSummary(exercisesSnapshot);
    const previousEntry = findPreviousWorkoutEntry(state.history, {
      presetId: pid || null,
      dayKey: day,
    });
    const loadComparison = computeLoadComparison(exercisesSnapshot, previousEntry);
    const entry = {
      dayKey: day,
      at: Date.now(),
      sourcePresetId: pid || null,
      presetLabel: presetMeta ? presetMeta.label : null,
      setCount: summaryStats.setCount,
      totalVolumeKg: summaryStats.totalVolumeKg,
      exercises: exercisesSnapshot,
    };
    state.history.unshift(entry);
    state.session = { dayKey: day, exercises: [], sourcePresetId: null };
    save();
    showToast("Treino concluído. Cargas da ficha guardadas para a próxima vez que a abrir.", { variant: "success" });
    openWorkoutSummaryModal({
      setCount: summaryStats.setCount,
      totalVolumeKg: summaryStats.totalVolumeKg,
      presetId: pid || null,
      presetLabel: presetMeta ? presetMeta.label : null,
      loadComparison,
    });
  });

  document.getElementById("btn-history").addEventListener("click", openHistoryForActiveTab);
  document.getElementById("btn-back").addEventListener("click", showMain);
  document.getElementById("btn-help").addEventListener("click", () => {
    document.getElementById("install-prompt").hidden = false;
    document.getElementById("install-prompt").scrollIntoView({ behavior: "smooth" });
  });
}

async function applyPresetFromSelect(id) {
  if (!id) {
    return;
  }
  if (id === state.session.sourcePresetId && state.session.exercises.length) {
    return;
  }
  const preset = getPresetWorkouts().find((x) => x.id === id);
  if (!preset) {
    return;
  }
  if (state.session.exercises.length) {
    const ok = await openConfirm({
      title: "Substituir treino?",
      message:
        "Substituir o treino de hoje pelo selecionado? A lista atual deixa de aparecer (não vai para o histórico).",
      confirmLabel: "Substituir",
      cancelLabel: "Cancelar",
    });
    if (!ok) {
      syncPresetTrigger();
      return;
    }
  }
  if (state.session.exercises.length && state.session.sourcePresetId) {
    recordLastWeightsFromSession(state.session.sourcePresetId, state.session.exercises);
  }
  const nextEx = preset.exercises.map((ex) => ({
    ...JSON.parse(JSON.stringify(ex)),
    id: uid(),
  }));
  applyLastWeightsToExercises(id, nextEx);
  state.session.exercises = nextEx;
  state.session.sourcePresetId = id;
  save();
}

function updatePresetListAriaSelected() {
  const id = state.session.sourcePresetId;
  document.querySelectorAll("#preset-option-list .preset-option").forEach((btn) => {
    const pid = btn.getAttribute("data-preset-id");
    btn.setAttribute("aria-selected", pid === id ? "true" : "false");
  });
}

function openPresetSheet() {
  const modal = document.getElementById("preset-modal");
  const trigger = document.getElementById("preset-trigger");
  if (!modal || modal.hidden === false) {
    return;
  }
  updatePresetListAriaSelected();
  modal.hidden = false;
  document.body.classList.add("modal-open");
  if (trigger) {
    trigger.setAttribute("aria-expanded", "true");
  }
  const first = document.querySelector("#preset-option-list .preset-option");
  (first || document.querySelector("[data-preset-sheet-dismiss]"))?.focus();
}

function closePresetSheet() {
  const modal = document.getElementById("preset-modal");
  const trigger = document.getElementById("preset-trigger");
  if (!modal || modal.hidden) {
    return;
  }
  modal.hidden = true;
  document.body.classList.remove("modal-open");
  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
    try {
      trigger.focus();
    } catch {
      /* ignore */
    }
  }
}

function getTodayHybridSlot() {
  const day = new Date().getDay();
  return HYBRID_WEEK_SCHEDULE[day] || null;
}

function renderHybridScheduleHint() {
  const el = document.getElementById("hybrid-schedule-hint");
  if (!el) {
    return;
  }
  const slot = getTodayHybridSlot();
  if (!slot || !slot.note) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  const prefix = slot.label ? `${slot.label}: ` : "";
  el.textContent = `${prefix}${slot.note}`;
}

function createPresetOptionButton(p, todaySlot) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "preset-option";
  if (todaySlot && todaySlot.type === "gym" && todaySlot.presetId === p.id) {
    btn.classList.add("preset-option--suggested");
  }
  btn.setAttribute("role", "option");
  btn.setAttribute("data-preset-id", p.id);
  const hint = p.scheduleHint ? `<span class="preset-option__hint">${escapeHtml(p.scheduleHint)}</span>` : "";
  const badge =
    todaySlot && todaySlot.type === "gym" && todaySlot.presetId === p.id
      ? `<span class="preset-option__badge">Hoje</span>`
      : "";
  btn.innerHTML = `<span class="preset-option__text"><span class="preset-option__main">${escapeHtml(p.label)}</span>${hint}</span>${badge}`;
  btn.addEventListener("click", async () => {
    closePresetSheet();
    await applyPresetFromSelect(p.id);
  });
  return btn;
}

function initPresetSheet() {
  const modal = document.getElementById("preset-modal");
  const ul = document.getElementById("preset-option-list");
  const trigger = document.getElementById("preset-trigger");
  if (!modal || !ul || !trigger) {
    return;
  }
  const todaySlot = getTodayHybridSlot();
  const all = getPresetWorkouts();
  const core = all.filter((p) => p.group !== "extra");
  const extra = all.filter((p) => p.group === "extra");
  ul.replaceChildren();

  const coreGroup = document.createElement("div");
  coreGroup.className = "preset-option-group";
  coreGroup.setAttribute("role", "group");
  coreGroup.setAttribute("aria-label", "Semana híbrida");
  const coreTitle = document.createElement("p");
  coreTitle.className = "preset-option-group__title";
  coreTitle.textContent = "Academia · ter / qui / sex / sáb (Mira seg · qua · dom)";
  coreGroup.appendChild(coreTitle);
  for (const p of core) {
    coreGroup.appendChild(createPresetOptionButton(p, todaySlot));
  }
  ul.appendChild(coreGroup);

  if (extra.length) {
    const details = document.createElement("details");
    details.className = "preset-option-extra";
    const summary = document.createElement("summary");
    summary.className = "preset-option-extra__summary";
    summary.textContent = "Opcional · avançado";
    details.appendChild(summary);
    const extraBody = document.createElement("div");
    extraBody.className = "preset-option-extra__body";
    extraBody.setAttribute("role", "group");
    extraBody.setAttribute("aria-label", "Treinos opcionais");
    const extraNote = document.createElement("p");
    extraNote.className = "preset-option-extra__note";
    extraNote.textContent = "Perna extra — fora dos 4 dias de academia.";
    extraBody.appendChild(extraNote);
    for (const p of extra) {
      extraBody.appendChild(createPresetOptionButton(p, todaySlot));
    }
    details.appendChild(extraBody);
    ul.appendChild(details);
  }
  trigger.addEventListener("click", () => {
    openPresetSheet();
  });
  modal.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) {
      return;
    }
    if (t.hasAttribute("data-preset-sheet-dismiss") || t.closest("[data-preset-sheet-dismiss]")) {
      e.preventDefault();
      closePresetSheet();
    }
  });
}

function initPresets() {
  initPresetSheet();
}

function registerSw() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const sw = new URL("sw.js", import.meta.url);
  navigator.serviceWorker
    .register(sw)
    .then((reg) => {
      reg.update().catch(() => {});
      if (reg.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner();
      }
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        if (!w) {
          return;
        }
        w.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) {
            showUpdateBanner();
          }
        });
      });
    })
    .catch((err) => {
      console.warn("Service worker:", err);
    });
}

function bootstrap() {
  initTimerUi();
  initUpdateReload();
  initMainActions();
  initPersistFlushes();
  initHistoryModal();
  initConfirmModal();
  initWorkoutSummaryModal();
  initGlobalEscape();
  installHint();
  registerSw();
  initPresets();
  initDietUi({ showToast });
  initCoachUi({
    showToast,
    getSnapshot: getCoachSnapshot,
    confirm: openConfirm,
  });
  initAppTabs();
  render();
}

function syncPresetTrigger() {
  const labelEl = document.getElementById("preset-trigger-label");
  if (!labelEl) {
    return;
  }
  const id = state.session.sourcePresetId;
  const preset = id && getPresetWorkouts().find((p) => p.id === id);
  labelEl.textContent = preset ? preset.label : "Selecione o treino";
  updatePresetListAriaSelected();
}

function render() {
  document.getElementById("date-label").textContent = formatDayLabel();
  renderHybridScheduleHint();
  renderExerciseList();
  syncPresetTrigger();
  scrollMainToTop();
}

bootstrap();

function initPersistFlushes() {
  const flush = () => flushPendingPersist();
  window.addEventListener("pagehide", flush, { capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flush();
    }
  });
  const list = document.getElementById("exercise-list");
  if (list) {
    list.addEventListener(
      "focusout",
      (e) => {
        const t = e.target;
        if (t && t.getAttribute("name") === "kg" && t.closest && t.closest(".exercise-card")) {
          flush();
        }
      },
      true
    );
  }
}

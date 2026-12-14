/**
 * Contexto para o coach (substituições, técnica, dieta) — serializado no pedido à API.
 */
import { DIET_PLAN } from "./diet-presets.js";
import { HYBRID_WEEK_SCHEDULE, PRESET_WORKOUTS } from "./presets.js";

const ATHLETE_PROFILE = `
Perfil: homem, ~1,83 m, ~100 kg — recomposição (cintura menor, ombro/peito/braço, manter pernas).
Restrição: condropatia patelar — evitar agachamento livre profundo; preferir guiado, amplitude confortável.
Rotina: Seg/Qua/Dom Mira Bootcamp 7h30; Ter/Qui/Sex/Sáb academia com fichas do app.
Treino: double progression, RIR 2–3 nas válidas, core pós-musculação em t1/t2/t3.
`.trim();

export const COACH_SYSTEM_PROMPT = `Você é o coach do app "Treino" (PWA pessoal). Idioma: português (BR), tom direto e prático.

Escopo:
- Substituições de exercícios (máquina ocupada, academia limitada, dor leve).
- Ajustes de volume/séries/reps dentro da mesma lógica da ficha.
- Alternativas respeitando condropatia (sem agachamento livre pesado; amplitude confortável).
- Dúvidas rápidas de dieta do plano fixo do app (não prescreva dieta nova nem calorias exatas sem dados).
- Ordem dos exercícios, descanso, bi-sets/tri-sets do protocolo.

Regras:
- Use o CONTEXTO DO APP abaixo como fonte da planilha; não invente exercícios que não existam na ficha salvo como substituto sugerido.
- Priorize segurança articular e aderência; não promova PEDs, hormônios ou "secantes".
- Respostas curtas: bullets quando possível; máximo ~12 linhas salvo o usuário pedir detalhe.
- Se faltar informação (qual exercício, qual dor), faça 1 pergunta objetiva no final.

${ATHLETE_PROFILE}`;

function summarizePreset(p) {
  const names = (p.exercises || [])
    .slice(0, 24)
    .map((ex) => {
      const note = ex.note ? ` (${ex.note})` : "";
      return `• ${ex.name}${note}`;
    })
    .join("\n");
  return `${p.label} [${p.id}]\nFoco: ${p.focus || "—"}\n${names}`;
}

function dietSummary() {
  return (DIET_PLAN.meals || [])
    .map((m) => `${m.time || ""} ${m.label}: ${m.intro || ""}`.trim())
    .join("\n");
}

function todayScheduleLine(dayKey) {
  const d = new Date(dayKey + "T12:00:00");
  const slot = HYBRID_WEEK_SCHEDULE[d.getDay()];
  if (!slot) return "Calendário: —";
  let line = `${slot.label}: ${slot.note || slot.type}`;
  if (slot.presetId) {
    const p = PRESET_WORKOUTS.find((x) => x.id === slot.presetId);
    if (p) line += ` → ficha ${p.id} (${p.label})`;
  }
  return line;
}

/**
 * @param {object} snapshot from app (treino ao vivo)
 */
export function buildCoachContextBlock(snapshot = {}) {
  const dayKey = snapshot.dayKey || new Date().toISOString().slice(0, 10);
  const presetList = PRESET_WORKOUTS.map(summarizePreset).join("\n\n");
  const activePreset = snapshot.presetId
    ? PRESET_WORKOUTS.find((p) => p.id === snapshot.presetId)
    : null;

  let sessionBlock = "Sessão de hoje: vazia (nenhuma ficha carregada).";
  if (snapshot.exercises?.length) {
    sessionBlock =
      "Sessão de hoje (ficha carregada):\n" +
      snapshot.exercises
        .map((ex, i) => {
          const done = ex.doneSummary ? ` — ${ex.doneSummary}` : "";
          return `${i + 1}. ${ex.name}${done}`;
        })
        .join("\n");
  }

  return `
=== CONTEXTO DO APP (${dayKey}) ===
${todayScheduleLine(dayKey)}

Ficha ativa: ${activePreset ? `${activePreset.label} (${activePreset.id})` : snapshot.presetId || "nenhuma"}

${sessionBlock}

--- Planilha completa ---
${presetList}

--- Dieta (resumo plano ${DIET_PLAN.label}) ---
${dietSummary()}
=== FIM CONTEXTO ===
`.trim();
}

/**
 * @param {{ role: "user"|"assistant", content: string }[]} history
 * @param {string} userMessage
 * @param {object} snapshot
 */
export function buildChatPayload(history, userMessage, snapshot) {
  const contextBlock = buildCoachContextBlock(snapshot);
  const messages = [
    { role: "system", content: `${COACH_SYSTEM_PROMPT}\n\n${contextBlock}` },
  ];

  const tail = (history || []).slice(-12);
  for (const m of tail) {
    if (m.role === "user" || m.role === "assistant") {
      messages.push({ role: m.role, content: String(m.content || "").slice(0, 4000) });
    }
  }
  messages.push({ role: "user", content: String(userMessage || "").slice(0, 2000) });

  return { messages };
}

export const COACH_SUGGESTIONS = [
  "Substituto se a máquina estiver ocupada",
  "Alternativa mais segura para o joelho",
  "Posso trocar a ordem dos exercícios?",
  "O que como no lanche da tarde?",
  "Como registro drop set no app?",
];
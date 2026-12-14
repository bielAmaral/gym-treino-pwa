import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildChatPayload, buildCoachContextBlock } from "../coach-context.js";

describe("coach-context", () => {
  it("includes preset and session in context block", () => {
    const block = buildCoachContextBlock({
      dayKey: "2026-12-14",
      presetId: "t1",
      exercises: [{ name: "Puxada pronada", doneSummary: "" }],
    });
    assert.match(block, /t1/);
    assert.match(block, /Puxada pronada/);
    assert.match(block, /condropatia/i);
  });

  it("buildChatPayload adds system, history and user message", () => {
    const { messages } = buildChatPayload(
      [{ role: "user", content: "oi" }],
      "substituto remada",
      { dayKey: "2026-12-14", presetId: "t2", exercises: [] }
    );
    assert.equal(messages[0].role, "system");
    assert.equal(messages[messages.length - 1].content, "substituto remada");
  });
});
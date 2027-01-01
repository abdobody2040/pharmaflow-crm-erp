import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  policy: {} as Record<string, unknown>,
  events: [] as Array<Record<string, unknown>>,
}));
vi.mock("./db", () => ({
  getDb: async () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [state.policy] }) }),
    }),
    insert: () => ({
      values: async (row: Record<string, unknown>) =>
        void state.events.push(row),
    }),
  }),
}));

import { invokeAiRoute } from "./services/aiGateway";
import { hidePeople } from "./services/aiPrivacy";
import { runAiTask } from "./services/aiTask";

describe("names taken out of a text", () => {
  it("hides names, emails and long numbers, and puts them back", () => {
    const people = hidePeople(["د. أحمد فؤاد", "صيدلية النور", "Mona Rep"]);
    const text =
      "قابلت د. أحمد فؤاد في صيدلية النور مع Mona، تليفون 01012345678 وايميل a.fouad@clinic.com، وأحمد طلب 20 علبة";
    const hidden = people.hide(text);
    for (const secret of ["أحمد", "فؤاد", "النور", "Mona", "0101", "@"])
      expect(hidden).not.toContain(secret);
    expect(hidden).toContain("20 علبة");
    expect(people.restore(hidden)).toBe(text);
  });

  it("finds another spelling and a joined letter, and leaves other words alone", () => {
    const people = hidePeople(["أحمد"]);
    expect(people.hide("سلمت لاحمد الكتيب")).toBe("سلمت ل[P1] الكتيب");
    expect(people.hide("محمد والأحمدي")).toBe("محمد والأحمدي");
  });

  it("keeps marks it does not know", () =>
    expect(hidePeople([]).restore("[P4]")).toBe("[P4]"));
});

describe("a request to the company's AI provider", () => {
  const scope = { tenantId: "tenant-a", userId: 7, role: "rep" } as any;
  const run = (input: string, features: any[] = ["ai"]) =>
    runAiTask(scope, features, {
      task: "note_check",
      system: "Check",
      input,
      schema: { type: "object" },
      parse: content => JSON.parse(content) as { text: string },
      names: ["Dr. Hala Mansour"],
    });
  const fetchMock = vi.fn();
  beforeEach(() => {
    state.events.length = 0;
    state.policy = {
      id: "policy",
      status: "active",
      dataSensitivity: "standard",
      defaultProvider: "anthropic",
      defaultModel: "claude-opus-5-6",
      localModel: null,
      taskRoutes: {},
    };
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      json: async () => ({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"text":"Ask [P1] again"}' }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("ANTHROPIC_API_KEY", "customer-key");
    vi.stubEnv("AI_LOCAL_MODEL_BASE_URL", "http://private.example");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends no name and keeps no text as evidence", async () => {
    const { answer } = await run("Met Dr. Hala Mansour about Cardio");
    expect(answer.text).toBe("Ask Dr. Hala Mansour again");
    const body = fetchMock.mock.calls[0][1].body as string;
    expect(body).toContain("about Cardio");
    expect(body).not.toMatch(/Hala|Mansour/);
    expect(JSON.stringify(state.events)).not.toMatch(/Hala|Cardio|again/);
    expect(state.events[0]).toMatchObject({ status: "completed" });
  });

  it("sends nothing when it is off or not open", async () => {
    await expect(run("About Cardio", [])).rejects.toThrow(/not open/);
    state.policy.status = "disabled";
    await expect(run("About Cardio")).rejects.toThrow(/not turned on/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a patient's details only to the company's own model", async () => {
    const note = "Patient named Samir had a rash";
    await expect(run(note)).rejects.toThrow(/identify a patient/);
    expect(fetchMock).not.toHaveBeenCalled();
    state.policy.dataSensitivity = "sensitive";
    state.policy.localModel = "private-model";
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"text":"ok"}' } }],
      }),
    });
    await run(note);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://private.example/v1/chat/completions"
    );
  });

  it("records a failure and never answers with half a text", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        stop_reason: "max_tokens",
        content: [{ type: "text", text: '{"text":"Ask' }],
      }),
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(run("About Cardio")).rejects.toThrow(/did not answer/);
    expect(state.events[0]).toMatchObject({ status: "failed" });
  });

  it("asks Anthropic for a fixed shape without the limits it refuses", async () => {
    await invokeAiRoute(
      { provider: "anthropic", model: "claude-opus-5-6" },
      {
        system: "s",
        input: "i",
        schema: {
          type: "object",
          properties: { score: { type: "number", minimum: 0, maximum: 9 } },
        },
      }
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).output_config).toEqual({
      format: {
        type: "json_schema",
        schema: { type: "object", properties: { score: { type: "number" } } },
      },
    });
  });
});

import { initTRPC } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import superjson from "superjson";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  fetchOfflineCopy,
  recordPresentation,
  sendQueued,
  serverAddress,
  signIn,
} from "../mobile/src/api";
import type { Account } from "../mobile/src/session";

const account: Account = {
  apiBaseUrl: "https://pharma.example",
  accessToken: "jwt",
  tenantSlug: "alpha",
  user: { id: 7, name: "Rep", email: "rep@example.com", role: "rep" },
  features: ["visits"],
};
const calls: Array<{ path: string; input: any; token: string | null }> = [];
const t = initTRPC.context<{ token: string | null }>().create({
  transformer: superjson,
});
const logged = t.procedure.use(({ ctx, path, getRawInput, next }) =>
  getRawInput().then(input => {
    calls.push({ path, input, token: ctx.token });
    return next();
  })
);
/** A real tRPC server, so a wrong request envelope fails here as it would in use. */
const router = t.router({
  auth: t.router({
    localLogin: logged
      .input(z.object({ email: z.string(), password: z.string() }))
      .mutation(({ input }) => {
        if (input.password !== "right") throw new Error("Invalid credentials");
        return {
          token: "jwt",
          user: { ...account.user, features: ["visits"] },
        };
      }),
  }),
  rep: t.router({
    offlineCopy: logged.query(() => ({
      plan: [
        {
          plannedVisitId: "p",
          plannedStartAt: new Date("2026-12-30T08:00:00Z"),
        },
      ],
      accounts: [],
      products: ["Cardio"],
    })),
    syncVisit: logged
      .input(z.object({ clientMutationId: z.string(), occurredAt: z.date() }))
      .mutation(() => ({ applied: true })),
  }),
  marketing: t.router({
    usage: t.router({
      record: logged
        .input(z.object({ occurredAt: z.date() }))
        .mutation(() => ({ id: "event-a" })),
    }),
  }),
});
const serve = () =>
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    fetchRequestHandler({
      endpoint: "/api/trpc",
      req: new Request(url, init),
      router,
      createContext: ({ req }) => ({ token: req.headers.get("authorization") }),
    })
  );

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("mobile requests", () => {
  it("signs in and shows the server's own message when it refuses", async () => {
    serve();
    await expect(
      signIn(account.apiBaseUrl, "rep@example.com ", "right", " Alpha ")
    ).resolves.toEqual({ step: "done", account });
    expect(calls[0].input).toMatchObject({
      email: "rep@example.com",
      tenantSlug: "alpha",
      returnToken: true,
    });
    await expect(
      signIn(account.apiBaseUrl, "rep@example.com", "wrong", "")
    ).rejects.toThrow("Invalid credentials");
  });

  it("sends a stored visit with its id and a real date", async () => {
    serve();
    await sendQueued(account, {
      id: "visit-1",
      type: "visit",
      payload: JSON.stringify({ occurredAt: "2026-12-30T08:00:00.000Z" }),
    });
    expect(calls[0]).toEqual({
      path: "rep.syncVisit",
      token: "Bearer jwt",
      input: {
        clientMutationId: "visit-1",
        occurredAt: new Date("2026-12-30T08:00:00Z"),
      },
    });
  });

  it("reads the copy kept on the phone and records shown content", async () => {
    serve();
    const copy = await fetchOfflineCopy(account);
    expect(copy.plan[0].plannedStartAt).toBe("2026-12-30T08:00:00.000Z");
    await expect(
      recordPresentation(account, { contentId: "c", accountId: "a" })
    ).resolves.toEqual({ id: "event-a" });
  });

  it("treats a proxy or Wi-Fi sign-in page as an unreachable server", async () => {
    for (const status of [200, 404, 502]) {
      vi.stubGlobal("fetch", async () => new Response("<html>", { status }));
      await expect(fetchOfflineCopy(account)).rejects.toMatchObject({
        status: 502,
      });
    }
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Network request failed");
    });
    await expect(fetchOfflineCopy(account)).rejects.toMatchObject({
      status: 0,
    });
  });

  it("accepts encrypted server addresses only", () => {
    expect(serverAddress(" CRM.example.com/ ")).toBe("https://crm.example.com");
    expect(serverAddress("http://crm.example.com")).toBeNull();
    expect(serverAddress("http://10.0.2.2:3000", true)).toBe(
      "http://10.0.2.2:3000"
    );
    expect(serverAddress("not an address")).toBeNull();
  });
});

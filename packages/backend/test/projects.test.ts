import { convexTest } from "convex-test";
import betterAuthTest from "@convex-dev/better-auth/test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, components } from "../convex/_generated/api";
import { issueInvitation } from "../convex/lib/invites";
import schema from "../convex/schema";
import { modules } from "../convex/test.setup";

const config = {
  format: "yaml" as const,
  text: `schemaVersion: 1
name: Dev Box
distro:
  family: debian
  release: "13"
architecture: x86_64
profile: minimal
packages: [git, curl]
outputs: [iso, container]
`,
};

function setup() {
  const t = convexTest(schema, modules);
  betterAuthTest.register(t);
  async function member(email: string) {
    const now = Date.now();
    const create = components.betterAuth.adapter.create;
    const user = await t.mutation(create, { input: { model: "user", data: { email, emailVerified: false, name: "Tester", createdAt: now, updatedAt: now } } });
    const session = await t.mutation(create, { input: { model: "session", data: {
      userId: user._id, token: email, expiresAt: now + 1e9, createdAt: now, updatedAt: now,
    } } });
    const as = t.withIdentity({ subject: user._id, sessionId: session._id });
    await as.mutation(api.profiles.ensureProfile, {});
    const { code } = await t.run(ctx => issueInvitation(ctx, { email, role: "member" }));
    expect((await as.mutation(api.profiles.acceptInvitation, { code })).ok).toBe(true);
    return as;
  }
  return { t, member };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("PACKAGE_RESOLUTION_MODE", "runner-only");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("appends immutable changes, compares, restores, forks and exports without an AI call", async () => {
  const { t, member } = setup();
  const as = await member("one@example.com");
  const preview = await as.query(api.projects.validate, config);
  const first = await as.mutation(api.projects.save, config);
  expect(first.specHash).toBe(preview.specHash);
  expect(first.specHash).toMatch(/^[0-9a-f]{64}$/);
  const edit = { ...config, projectId: first.projectId, expectedRevision: 1, text: config.text.replace("minimal", "xfce") };
  const second = await as.mutation(api.projects.save, edit);
  await expect(as.mutation(api.projects.save, edit)).rejects.toThrow(/Reload/);
  expect(await as.query(api.projects.compare, { before: first.revisionId, after: second.revisionId }))
    .toEqual([{ field: "profile", before: "minimal", after: "xfce" }]);
  const restored = await as.mutation(api.projects.copyRevision, { revisionId: first.revisionId, mode: "restore" });
  expect(restored).toMatchObject({ revision: 3, specHash: first.specHash, projectId: first.projectId });
  const fork = await as.mutation(api.projects.copyRevision, { revisionId: first.revisionId, mode: "fork" });
  expect(fork.projectId).not.toBe(first.projectId);
  expect(fork.revision).toBe(1);
  const paginationOpts = { numItems: 20, cursor: null };
  expect((await as.query(api.projects.list, { paginationOpts })).page).toHaveLength(2);
  const history = await as.query(api.projects.history, { paginationOpts, projectId: first.projectId });
  expect(history.page.map(r => r.spec.profile)).toEqual(["minimal", "xfce", "minimal"]);
  const exported = await as.query(api.projects.exportConfig, { revisionId: second.revisionId, format: "json" });
  expect(JSON.parse(exported.text).profile).toBe("xfce");
  expect(await t.run(ctx => ctx.db.query("builds").first())).toBeNull();
  const other = await member("two@example.com");
  await expect(other.mutation(api.projects.copyRevision, { revisionId: first.revisionId, mode: "fork" })).rejects.toThrow(/not found/);
  await expect(other.action(api.projects.start, { revisionId: first.revisionId, clientRequestId: "start-first" })).rejects.toThrow(/not found/);
});

it("checks packages, handles replay, links historical revisions and checks quota atomically", async () => {
  const { t, member } = setup();
  const as = await member("owner@example.com");
  const first = await as.mutation(api.projects.save, config);
  const second = await as.mutation(api.projects.save, { ...config, projectId: first.projectId, text: config.text.replace("minimal", "xfce") });
  const args = { revisionId: first.revisionId, clientRequestId: "start-first" };
  vi.stubEnv("PACKAGE_RESOLUTION_MODE", "archive");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("git | 1 | trixie | amd64")).mockRejectedValueOnce(new Error("down")));
  await expect(as.action(api.projects.start, args)).rejects.toThrow(/curl/);
  await expect(as.action(api.projects.start, args)).rejects.toThrow(/archive/);
  expect(await t.run(ctx => ctx.db.query("builds").first())).toBeNull();
  vi.stubEnv("PACKAGE_RESOLUTION_MODE", "runner-only");
  const [a, b] = await Promise.all([as.action(api.projects.start, args), as.action(api.projects.start, args)]);
  expect(a).toEqual(b);
  expect(await t.run(ctx => ctx.db.get(a.buildId))).toMatchObject({ status: "queued", specRevisionId: first.revisionId });
  await expect(as.action(api.projects.start, { ...args, revisionId: second.revisionId })).rejects.toThrow(/different build/);
  for (let i = 0; i < 2; i++) await as.action(api.projects.start, { ...args, clientRequestId: "more-builds-" + i });
  await expect(as.action(api.projects.start, { ...args, clientRequestId: "over-quota" })).rejects.toThrow(/unfinished/);
  expect(await t.run(ctx => ctx.db.query("usageRecords").first())).toBeNull();
});

it("checks recorded candidates on historical builds and prevents changing the check on replay", async () => {
  const { t, member } = setup();
  const as = await member("archive@example.com");
  const { revisionId } = await as.mutation(api.projects.save, config);
  const args = { revisionId, clientRequestId: "historical", checkRecordedVersions: true };
  await expect(as.action(api.projects.start, args)).rejects.toThrow(/no complete archive version record/);
  // Simulate the archived evidence attached to a generated revision.
  await t.run(ctx => ctx.db.patch(revisionId, {
    packageResolution: "archive",
    resolvedPackages: ["git", "curl"].map(name => ({ name, version: "1", component: "main" })),
  }));
  const restored = await as.mutation(api.projects.copyRevision, { revisionId, mode: "restore" });
  args.revisionId = restored.revisionId;
  const archive = vi.fn()
    .mockResolvedValueOnce(new Response("git | 2 | trixie | amd64\ncurl | 1 | trixie | amd64"))
    .mockResolvedValueOnce(new Response("git | 1 | trixie | amd64\ncurl | 1 | trixie | amd64"));
  vi.stubGlobal("fetch", archive);
  await expect(as.action(api.projects.start, args)).rejects.toThrow(/git=1/);
  expect(await t.run(ctx => ctx.db.query("builds").first())).toBeNull();
  const result = await as.action(api.projects.start, args);
  expect(await as.action(api.projects.start, args)).toEqual(result);
  await expect(as.action(api.projects.start, { ...args, checkRecordedVersions: false })).rejects.toThrow(/different build/);
  expect(archive).toHaveBeenCalledTimes(2);
});

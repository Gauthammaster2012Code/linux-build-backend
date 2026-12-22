import { canonicalJson } from "@linxgen/spec";
import { normalizeConfiguration, parseConfiguration, serializeConfiguration, type ConfigurationFormat } from "@linxgen/spec/configuration";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { appError, requireMember, type ReaderCtx } from "./lib/access";
import { appendEvent, unfinishedBuilds } from "./lib/buildOps";
import { packageResolutionMode } from "./lib/config";
import { sha256Hex } from "./lib/crypto";
import { packageHint, resolvePackagesInArchive } from "./lib/packages";
import { getSettings } from "./lib/settings";

const format = v.union(v.literal("yaml"), v.literal("json"));
const documentArgs = { text: v.string(), format };
const revisionId = v.id("specRevisions");
type Owner = Id<"profiles">;

async function ownedProject(ctx: ReaderCtx, owner: Owner, id: Id<"projects">) {
  const project = await ctx.db.get(id);
  if (!project || project.ownerId !== owner) throw appError("NOT_FOUND", "Project not found.");
  return project;
}

async function ownedRevision(ctx: ReaderCtx, owner: Owner, id: Id<"specRevisions">) {
  const rev = await ctx.db.get(id);
  if (!rev || rev.ownerId !== owner) throw appError("NOT_FOUND", "Revision not found.");
  await ownedProject(ctx, owner, rev.projectId);
  return rev;
}

async function decode(text: string, format: ConfigurationFormat) {
  try {
    const { canonical, ...config } = parseConfiguration(text, format);
    return { ...config, specHash: await sha256Hex(canonical) };
  } catch (e) {
    throw appError("INVALID_CONFIGURATION", e instanceof Error ? e.message.slice(0, 500) : "Invalid configuration.");
  }
}

export const validate = query({
  args: documentArgs,
  handler: async (ctx, args) => {
    await requireMember(ctx);
    return decode(args.text, args.format);
  },
});

export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const owner = await requireMember(ctx);
    return ctx.db.query("projects").withIndex("by_owner_updated", q => q.eq("ownerId", owner._id)).order("desc").paginate(paginationOpts);
  },
});

export const history = query({
  args: { projectId: v.id("projects"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { projectId, paginationOpts }) => {
    const owner = await requireMember(ctx);
    await ownedProject(ctx, owner._id, projectId);
    return ctx.db.query("specRevisions").withIndex("by_project", q => q.eq("projectId", projectId)).order("desc").paginate(paginationOpts);
  },
});

export const exportConfig = query({
  args: { revisionId, format },
  handler: async (ctx, args) => {
    const owner = await requireMember(ctx);
    const rev = await ownedRevision(ctx, owner._id, args.revisionId);
    return { text: serializeConfiguration(rev.spec, args.format), specHash: rev.specHash };
  },
});

export const compare = query({
  args: { before: revisionId, after: revisionId },
  handler: async (ctx, args) => {
    const owner = await requireMember(ctx);
    const a = normalizeConfiguration((await ownedRevision(ctx, owner._id, args.before)).spec).spec;
    const b = normalizeConfiguration((await ownedRevision(ctx, owner._id, args.after)).spec).spec;
    return (Object.keys(a) as (keyof typeof a)[]).filter(k => canonicalJson(a[k]) !== canonicalJson(b[k]))
      .map(field => ({ field, before: a[field], after: b[field] }));
  },
});

async function appendRevision(
  ctx: MutationCtx, ownerId: Owner, config: Awaited<ReturnType<typeof decode>> & Partial<Pick<Doc<"specRevisions">, "resolvedPackages" | "packageResolution">>,
  projectId?: Id<"projects">, sourceRevisionId?: Id<"specRevisions">, expectedRevision?: number,
) {
  const now = Date.now();
  let previous = 0;
  if (projectId) {
    await ownedProject(ctx, ownerId, projectId);
    const id = projectId;
    const head = await ctx.db.query("specRevisions").withIndex("by_project", q => q.eq("projectId", id)).order("desc").first();
    previous = head?.revision ?? 0;
    await ctx.db.patch(id, { name: config.spec.name, updatedAt: now });
  } else {
    projectId = await ctx.db.insert("projects", { ownerId, name: config.spec.name, createdAt: now, updatedAt: now });
  }
  if (expectedRevision !== undefined && expectedRevision !== previous) throw appError("REVISION_CONFLICT", "Reload the latest revision before saving.");
  const revision = previous + 1;
  const id = await ctx.db.insert("specRevisions", {
    ...config, ownerId, projectId, revision, sourceRevisionId, schemaVersion: config.spec.schemaVersion,
    resolvedPackages: config.resolvedPackages ?? [], packageResolution: config.packageResolution ?? "runner-only", createdAt: now,
  });
  return { projectId, revisionId: id, revision, specHash: config.specHash };
}

export const save = mutation({
  args: { ...documentArgs, projectId: v.optional(v.id("projects")), expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const owner = await requireMember(ctx);
    return appendRevision(ctx, owner._id, await decode(args.text, args.format), args.projectId, undefined, args.expectedRevision);
  },
});

export const copyRevision = mutation({
  args: { revisionId, mode: v.union(v.literal("fork"), v.literal("restore")), expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const owner = await requireMember(ctx);
    const source = await ownedRevision(ctx, owner._id, args.revisionId);
    const { spec, canonical } = normalizeConfiguration(source.spec);
    if (await sha256Hex(canonical) !== source.specHash) throw appError("INVALID_CONFIGURATION", "Stored revision failed its checksum.");
    const config = {
      spec, specHash: source.specHash, inferredDefaults: source.inferredDefaults,
      resolvedPackages: source.resolvedPackages, packageResolution: source.packageResolution,
    };
    return appendRevision(ctx, owner._id, config, args.mode === "fork" ? undefined : source.projectId, source._id, args.expectedRevision);
  },
});

const startArgs = { revisionId, clientRequestId: v.string(), checkRecordedVersions: v.optional(v.boolean()) };

async function checkStart(ctx: ReaderCtx, args: { revisionId: Id<"specRevisions">; clientRequestId: string; checkRecordedVersions?: boolean }) {
  const { _id: ownerId } = await requireMember(ctx);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.clientRequestId)) throw appError("INVALID_REQUEST", "Invalid request id.");
  const rev = await ownedRevision(ctx, ownerId, args.revisionId);
  const existing = await ctx.db.query("builds").withIndex("by_owner_client", q =>
    q.eq("ownerId", ownerId).eq("clientRequestId", args.clientRequestId)).unique();
  if (existing && (existing.specRevisionId !== rev._id || existing.retryOfBuildId || existing.generationRequestId ||
    Boolean(existing.checkedRecordedVersions) !== Boolean(args.checkRecordedVersions))) {
    throw appError("REQUEST_CONFLICT", "This request ID belongs to a different build.");
  }
  if (!existing) {
    const limit = (await getSettings(ctx)).maxPendingBuildsPerUser;
    if ((await unfinishedBuilds(ctx, ownerId, limit)).length >= limit) throw appError("QUOTA_EXCEEDED", "Wait for an unfinished build to complete.");
  }
  const { spec, canonical } = normalizeConfiguration(rev.spec);
  if (await sha256Hex(canonical) !== rev.specHash) throw appError("INVALID_CONFIGURATION", "Stored revision failed its checksum.");
  return { ownerId, spec, projectId: rev.projectId, existingId: existing?._id, recorded: rev.resolvedPackages };
}

export const preflight = internalQuery({ args: startArgs, handler: checkStart });

export const enqueue = internalMutation({
  args: startArgs,
  handler: async (ctx, args) => {
    // Recheck after the network call so revocation, concurrent starts and quota changes are atomic.
    const { existingId, ownerId, spec, projectId } = await checkStart(ctx, args);
    if (existingId) return existingId;
    const now = Date.now();
    const id = await ctx.db.insert("builds", {
      projectId, ownerId, clientRequestId: args.clientRequestId, specRevisionId: args.revisionId,
      checkedRecordedVersions: args.checkRecordedVersions,
      title: spec.name, status: "queued", statusChangedAt: now, requestedOutputs: spec.outputs,
      outputResults: spec.outputs.map(output => ({ output, status: "pending" as const })),
      attemptCount: 0, eventCount: 0, queuedAt: now, createdAt: now,
    });
    await ctx.db.patch(projectId, { latestBuildId: id, updatedAt: now });
    await appendEvent(ctx, (await ctx.db.get(id))!, { level: "info", stage: "queued", message: "Saved configuration queued." });
    await ctx.scheduler.runAfter(0, internal.orchestrator.tick, {});
    return id;
  },
});

export const start = action({
  args: startArgs,
  handler: async (ctx, args): Promise<{ buildId: Id<"builds"> }> => {
    const { spec, existingId, recorded } = await ctx.runQuery(internal.projects.preflight, args);
    if (existingId) return { buildId: existingId };
    const versions = new Map(recorded.map(p => [p.name, p.version]));
    if (args.checkRecordedVersions && spec.packages.some(name => !versions.get(name) || versions.get(name) === "unknown")) {
      throw appError("VERSIONS_UNRECORDED", "This revision has no complete archive version record. Choose a configuration rebuild.");
    }
    if (args.checkRecordedVersions || packageResolutionMode() === "archive") {
      const result = await resolvePackagesInArchive(spec.distro, spec.packages).catch(() => {
        throw appError("ARCHIVE_UNAVAILABLE", "Cannot reach the official package archive. Retry when the repository is available.");
      });
      if (result.missing.length) throw appError("PACKAGES_MISSING", "Unavailable for this distribution and architecture: " + result.missing.map(name => name + packageHint(name, spec.distro.family)).join("; "));
      if (args.checkRecordedVersions) {
        const current = new Map(result.found.map(p => [p.name, p.version]));
        const drift = spec.packages.filter(name => current.get(name) !== versions.get(name));
        if (drift.length) {
          const expected = drift.map(name => name + "=" + versions.get(name)).join(", ");
          throw appError("DEPENDENCY_DRIFT", "Archive candidates differ from the recorded versions. Review before rebuilding: " + expected);
        }
      }
    }
    return { buildId: await ctx.runMutation(internal.projects.enqueue, args) };
  },
});

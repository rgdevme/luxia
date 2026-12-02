import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveAgentMetadata, resolveAgentSources } from "../../src/core/agent-sources.js";
import type { AgnosConfig } from "../../src/core/index.js";

let root: string;
let ctx: { projectRoot: string; storeDir: string };

async function write(
  file: string,
  content = "---\nname: Sample\ndescription: Example\n---\nInstructions\n",
): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "agnos-agent-sources-"));
  ctx = { projectRoot: path.join(root, "project"), storeDir: path.join(root, "store", "v1") };
  await write(path.join(ctx.storeDir, "agents", "nested", "review.md"));
  await write(path.join(ctx.storeDir, "agents", "other.md"));
  await write(path.join(ctx.projectRoot, ".agnos", "agents", "local.md"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("agent source selection", () => {
  it("always selects local definitions and opts into global files by relative glob", async () => {
    expect((await resolveAgentSources({}, ctx)).map((source) => source.id)).toEqual(["local"]);
    expect(
      (await resolveAgentSources({ agents: { match: [] } }, ctx)).map((source) => source.id),
    ).toEqual(["local"]);
    const config: AgnosConfig = { agents: { match: ["nested/**/*.md"] } };
    const sources = await resolveAgentSources(config, ctx);
    expect(sources.map((source) => source.id)).toEqual(["local", "nested/review"]);
    expect(sources.find((source) => source.id === "nested/review")?.origin).toBe("global");
  });

  it("lets project definitions shadow matching global definitions", async () => {
    await write(path.join(ctx.projectRoot, ".agnos", "agents", "nested", "review.md"));
    const sources = await resolveAgentSources({ agents: { match: ["**/*.md"] } }, ctx);
    expect(sources).toHaveLength(3);
    expect(sources.find((source) => source.id === "nested/review")?.origin).toBe("project");
  });

  it("replaces whole fields and removes null fields for one harness", async () => {
    const file = path.join(ctx.projectRoot, ".agnos", "agents", "local.md");
    await write(
      file,
      "---\nname: Shared\ndescription: Common\ntools: [Read, Write]\nsettings: {a: 1, b: 2}\nharness:\n  codex:\n    description: Codex\n    tools: null\n    settings: {b: 3}\n---\nBody wins\n",
    );
    const source = (await resolveAgentSources({}, ctx))[0];
    if (!source) throw new Error("expected a project agent source");
    const codex = await resolveAgentMetadata(source, "codex");
    const claude = await resolveAgentMetadata(source, "claude-code");
    expect(claude.parseError).toBeUndefined();
    expect(codex.metadata).toEqual({ name: "Shared", description: "Codex", settings: { b: 3 } });
    expect(claude.metadata?.["tools"]).toEqual(["Read", "Write"]);
    expect(codex.metadata).not.toHaveProperty("harness");
    expect(codex.instructions).toContain("Body wins");
  });

  it("keeps malformed definitions selected for advisory reporting", async () => {
    const file = path.join(ctx.projectRoot, ".agnos", "agents", "local.md");
    await write(file, "---\nname: [bad\n---\n");
    const source = (await resolveAgentSources({}, ctx))[0];
    if (!source) throw new Error("expected a project agent source");
    expect((await resolveAgentMetadata(source, "codex")).parseError).toBeTruthy();
    expect(source.id).toBe("local");
  });
});

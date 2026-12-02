import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import matter from "gray-matter";
import TOML from "@iarna/toml";
import type {
  AgnosConfig,
  HarnessAdapter,
  MaterializeContext,
  RunContext,
} from "../../src/core/index.js";
import { createLogger } from "../../src/core/index.js";
import { encodeAgentId } from "../../src/core/agent-sources.js";
import { validateAgentForHarness } from "../../src/core/agent-metadata.js";
import { harnessDomain, renderHarness } from "../../src/domains/harness/index.js";
import claude from "../../src/harnesses/adapters/claude-code/index.js";
import codex from "../../src/harnesses/adapters/codex/index.js";
import gemini from "../../src/harnesses/adapters/gemini-cli/index.js";

let root: string;
let config: AgnosConfig;

function context(harnessId: string, dryRun = false): MaterializeContext {
  return {
    agnosRoot: path.join(root, ".agnos"),
    projectRoot: root,
    storeDir: path.join(root, "store", "v1"),
    configPath: path.join(root, "agnos.json"),
    logger: createLogger({ quiet: true }),
    fetcher: {} as never,
    repositoryTracker: {} as never,
    linker: {} as never,
    dryRun,
    harnessId,
    indent: "",
  };
}

async function write(rel: string, content: string): Promise<void> {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

function output(adapter: HarnessAdapter, id = "review"): string {
  const directory =
    adapter.id === "claude-code" ? ".claude" : adapter.id === "codex" ? ".codex" : ".gemini";
  return path.join(
    root,
    directory,
    "agents",
    `${encodeAgentId(id)}${adapter.id === "codex" ? ".toml" : ".md"}`,
  );
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "agnos-agent-render-"));
  config = { schemaVersion: 1, harness: ["claude-code", "codex", "gemini-cli"], agents: {} };
  await write(
    ".agnos/agents/review.md",
    "---\nname: review\ndescription: Reviews changes\ntools: [Read]\nharness:\n  codex:\n    tools: null\n---\nReview carefully.\n",
  );
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("agent native rendering", () => {
  it("emits each native format with the body as instructions and strips overrides", async () => {
    for (const adapter of [claude, codex, gemini])
      await renderHarness(adapter, config, context(adapter.id));
    const claudeContent = await fs.readFile(output(claude), "utf8");
    const geminiContent = await fs.readFile(output(gemini), "utf8");
    const codexContent = TOML.parse(await fs.readFile(output(codex), "utf8"));
    expect(matter(claudeContent).data).toMatchObject({ name: "review", tools: ["Read"] });
    expect(matter(geminiContent).data).toMatchObject({ name: "review", tools: ["Read"] });
    expect(claudeContent).toContain("Review carefully.");
    expect(codexContent).toMatchObject({
      name: "review",
      developer_instructions: "Review carefully.\n",
    });
    expect(codexContent).not.toHaveProperty("harness");
    expect(codexContent).not.toHaveProperty("tools");
  });

  it("preserves mtimes, unowned collisions, and honors dry runs", async () => {
    await renderHarness(claude, config, context(claude.id));
    const file = output(claude);
    const past = new Date(2020, 0, 1);
    await fs.utimes(file, past, past);
    await renderHarness(claude, config, context(claude.id));
    expect((await fs.stat(file)).mtimeMs).toBe(past.getTime());
    await fs.writeFile(file, "user file\n");
    await renderHarness(claude, config, context(claude.id));
    expect(await fs.readFile(file, "utf8")).toBe("user file\n");
    await fs.rm(file);
    await renderHarness(claude, config, context(claude.id, true));
    await expect(fs.stat(file)).rejects.toThrow();
  });

  it("prunes only owned outputs after disabling, deletion, or harness cleanup", async () => {
    await renderHarness(codex, config, context(codex.id));
    await write(
      ".codex/agents/personal.toml",
      "name = 'personal'\n# agnos:managed-agent mentioned in a note\n",
    );
    await fs.rm(path.join(root, ".agnos/agents/review.md"));
    await renderHarness(codex, config, context(codex.id));
    await expect(fs.stat(output(codex))).rejects.toThrow();
    expect(await fs.readFile(path.join(root, ".codex/agents/personal.toml"), "utf8")).toContain(
      "personal",
    );
    await write(
      ".agnos/agents/review.md",
      "---\nname: review\ndescription: Reviews\n---\nInstructions\n",
    );
    await renderHarness(codex, config, context(codex.id));
    if (!codex.cleanup) throw new Error("Codex cleanup is required");
    await codex.cleanup(context(codex.id));
    await expect(fs.stat(output(codex))).rejects.toThrow();
  });

  it("prunes owned agents when a harness is removed from configuration", async () => {
    await renderHarness(codex, config, context(codex.id));
    await write("agnos.json", JSON.stringify({ schemaVersion: 1, harness: [], agents: {} }));
    if (!harnessDomain.run) throw new Error("harness run is required");
    await harnessDomain.run({ dry: false, once: true, quiet: true, interactive: false }, {
      ...context(codex.id),
      flags: { dry: false, once: true, quiet: true, help: false, init: false, yes: false },
    } as RunContext);
    await expect(fs.stat(output(codex))).rejects.toThrow();
  });

  it("retains last good output for malformed source and isolates failing validators", async () => {
    await renderHarness(codex, config, context(codex.id));
    const before = await fs.readFile(output(codex), "utf8");
    await write(".agnos/agents/review.md", "---\nname: [bad\n---\n");
    await renderHarness(codex, config, context(codex.id));
    expect(await fs.readFile(output(codex), "utf8")).toBe(before);
    const adapter = {
      ...codex,
      validateAgentMetadata: vi.fn(() => {
        throw new Error("broken");
      }),
    };
    const result = await validateAgentForHarness(
      { id: "review", file: path.join(root, ".agnos/agents/review.md"), origin: "project" },
      adapter,
    );
    expect(result.diagnostics[0]?.code).toBe("agent-metadata-parse");
    await write(
      ".agnos/agents/review.md",
      "---\nname: review\ndescription: Reviews\n---\nInstructions\n",
    );
    const valid = await validateAgentForHarness(
      { id: "review", file: path.join(root, ".agnos/agents/review.md"), origin: "project" },
      adapter,
    );
    expect(valid.diagnostics[0]?.code).toBe("agent-metadata-validator-failed");
  });
});

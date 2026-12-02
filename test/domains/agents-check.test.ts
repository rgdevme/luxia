import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandContext, LogInput, Logger } from "../../src/core/index.js";
import agents from "../../src/domains/agents/index.js";

let root: string;
let warnings: string[];
let successes: string[];

function capture(input: LogInput): string {
  return typeof input === "string" ? input : input.message;
}

function context(flags: Record<string, unknown> = {}): CommandContext {
  const logger = {
    warn: vi.fn((input: LogInput) => {
      warnings.push(capture(input));
    }),
    success: vi.fn((input: LogInput) => {
      successes.push(capture(input));
    }),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    progress: vi.fn(),
  } as unknown as Logger;
  return {
    projectRoot: root,
    agnosRoot: path.join(root, ".agnos"),
    storeDir: path.join(root, "store", "v1"),
    configPath: path.join(root, "agnos.json"),
    logger,
    fetcher: {} as never,
    repositoryTracker: {} as never,
    linker: {} as never,
    args: [],
    flags: { dry: false, once: true, quiet: true, help: false, init: false, yes: false, ...flags },
  };
}

async function runCheck(flags: Record<string, unknown> = {}): Promise<void> {
  const command = agents.commands?.["check"];
  if (!command) throw new Error("missing agents check command");
  await command.run(context(flags));
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "agnos-agents-check-"));
  warnings = [];
  successes = [];
  await fs.mkdir(path.join(root, ".agnos", "agents"), { recursive: true });
  await fs.writeFile(
    path.join(root, "agnos.json"),
    JSON.stringify({ schemaVersion: 1, harness: ["claude-code"], agents: {} }),
  );
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("agents check", () => {
  it("reports missing fields while leaving definitions enabled", async () => {
    await fs.writeFile(
      path.join(root, ".agnos/agents/review.md"),
      "---\nname: review\n---\nbody\n",
    );
    await runCheck();
    expect(warnings.join(" ")).toContain("description");
    expect(await fs.stat(path.join(root, ".agnos/agents/review.md"))).toBeTruthy();
  });

  it("checks an explicitly selected disabled harness and only selected ids", async () => {
    await fs.writeFile(
      path.join(root, ".agnos/agents/review.md"),
      "---\nname: Bad Name\ndescription: Review\n---\nbody\n",
    );
    await fs.writeFile(
      path.join(root, ".agnos/agents/other.md"),
      "---\nname: other\ndescription: Other\n---\nbody\n",
    );
    await runCheck({ harness: "gemini-cli", agents: "review" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("review");
    expect(warnings[0]).toContain("name");
  });

  it("reports valid selected sources without writing anything", async () => {
    await fs.writeFile(
      path.join(root, ".agnos/agents/review.md"),
      "---\nname: review\ndescription: Review\n---\nbody\n",
    );
    await runCheck();
    expect(warnings).toEqual([]);
    expect(successes[0]).toContain("checked 1 agent source");
    await expect(fs.stat(path.join(root, ".claude/agents"))).rejects.toThrow();
  });
});

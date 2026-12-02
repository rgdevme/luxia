import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandContext, Domain, LogInput, Logger } from "../../src/core/index.js";
import agents from "../../src/domains/agents/index.js";
import skills from "../../src/domains/skills/index.js";
import references from "../../src/domains/references/index.js";
import mcp from "../../src/domains/mcp/index.js";

let root: string;
let lines: string[];

function logger(): Logger {
  const capture = (input: LogInput): void => {
    lines.push(typeof input === "string" ? input : `${input.message} ${input.status ?? ""}`);
  };
  return {
    info: vi.fn(capture),
    success: vi.fn(capture),
    warn: vi.fn(capture),
    error: vi.fn(capture),
    debug: vi.fn(capture),
    progress: vi.fn(() => ({ update: vi.fn(), stop: vi.fn() })),
  } as unknown as Logger;
}

function context(flags: Record<string, unknown> = {}): CommandContext {
  return {
    agnosRoot: path.join(root, ".agnos"),
    projectRoot: root,
    storeDir: path.join(root, "store", "v1"),
    configPath: path.join(root, "agnos.json"),
    logger: logger(),
    repositoryTracker: {
      add: vi.fn(() => {
        throw new Error("must not acquire");
      }),
    } as never,
    fetcher: {
      fetch: vi.fn(() => {
        throw new Error("must not fetch");
      }),
    } as never,
    linker: {} as never,
    args: [],
    flags: { dry: false, once: true, quiet: true, help: false, init: false, yes: false, ...flags },
  };
}

async function write(rel: string, content: string): Promise<void> {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function run(domain: Domain, command: "ls" | "list", ctx: CommandContext): Promise<string[]> {
  lines = [];
  const runner = domain.commands?.[command];
  if (!runner) throw new Error(`missing ${domain.id} ${command} command`);
  await runner.run(ctx);
  return [...lines];
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "agnos-source-list-"));
  lines = [];
  await write(
    "agnos.json",
    JSON.stringify({
      schemaVersion: 1,
      harness: ["codex"],
      agents: { match: ["**/*.md"] },
      skills: {
        sources: {
          local: { source: "https://user:secret@example.com/local?token=hidden" },
          remote: {
            source: "https://user:secret@example.com/remote?token=hidden",
            branch: "main",
            glob: "skills/*",
          },
        },
      },
      references: {
        sources: {
          docs: {
            source: "https://user:secret@example.com/docs?token=hidden",
            glob: "docs/*",
            commit: "abc123",
          },
        },
      },
      mcp: {
        servers: [
          {
            name: "manual",
            command: "secret-command",
            args: ["secret-arg"],
            env: ["API_KEY"],
            headers: { Authorization: "secret-header" },
          },
          {
            name: "registry",
            source: "io.example.registry",
            version: "1.2.3",
            transport: "http",
            command: "https://user:secret@example.com/mcp",
          },
        ],
      },
    }),
  );
  await write(
    ".agnos/agents/nested/review.md",
    "---\nname: review\ndescription: Review\n---\nbody\n",
  );
  await write("store/v1/agents/nested/review.md", "---\nname: global\n---\nbody\n");
  await write("store/v1/agents/other.md", "---\nname: other\n---\nbody\n");
  await write(".agnos/skills/local/SKILL.md", "---\nname: local\n---\nbody\n");
  await write(".codex/agents/replica.toml", "name = 'replica'\n");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("source listings", () => {
  it("shows effective sources once and makes ls and list identical", async () => {
    for (const domain of [agents, skills, references, mcp]) {
      const ctx = context();
      expect(await run(domain, "ls", ctx)).toEqual(await run(domain, "list", ctx));
    }
    const agentLines = await run(agents, "ls", context());
    expect(agentLines).toHaveLength(2);
    expect(agentLines.find((line) => line.startsWith("nested/review"))).toContain("project:");
    expect(agentLines.join(" ")).not.toContain("replica.toml");
    const skillLines = await run(skills, "ls", context());
    expect(skillLines).toHaveLength(2);
    expect(skillLines.find((line) => line.startsWith("local"))).toContain("local:");
    expect(skillLines.find((line) => line.startsWith("remote"))).toContain("glob=skills/*");
    expect((await run(references, "ls", context()))[0]).toContain("commit=abc123");
    const mcpLines = await run(mcp, "ls", context());
    expect(mcpLines.join(" ")).toContain("http registry: io.example.registry version=1.2.3");
    expect(mcpLines.join(" ")).toContain("stdio manual");
  });

  it("never reveals credentials, commands, arguments, headers, or environment values", async () => {
    const outputs: string[] = [];
    for (const domain of [agents, skills, references, mcp])
      outputs.push(...(await run(domain, "ls", context())));
    const output = outputs.join(" ");
    for (const secret of [
      "secret",
      "hidden",
      "secret-command",
      "secret-arg",
      "API_KEY",
      "Authorization",
    ]) {
      expect(output).not.toContain(secret);
    }
  });

  it("reports empty sources clearly", async () => {
    await write("agnos.json", JSON.stringify({ schemaVersion: 1 }));
    await fs.rm(path.join(root, ".agnos"), { recursive: true });
    for (const domain of [agents, skills, references, mcp]) {
      expect((await run(domain, "ls", context()))[0]).toMatch(
        /no .* sources are (configured|enabled)/i,
      );
    }
  });
});

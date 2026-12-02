import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { DomainRunOptions, RunContext } from "../../src/core/index.js";
import { createLogger, loadPlugins } from "../../src/core/index.js";
import { startWatch } from "../../src/core/watch.js";
import { encodeAgentId } from "../../src/core/agent-sources.js";

let tmp: string;

const OPTS: DomainRunOptions = { dry: false, once: false, quiet: true, interactive: false };

function ctxFor(root: string): RunContext {
  return {
    agnosRoot: root,
    projectRoot: root,
    storeDir: path.join(root, "store"),
    configPath: path.join(root, "agnos.json"),
    logger: createLogger({ quiet: true }),
    fetcher: {} as never,
    linker: {} as never,
    dryRun: false,
    flags: { dry: false, once: false, quiet: true, help: false, init: false, yes: false },
  };
}

const read = (rel: string) => fs.readFile(path.join(tmp, rel), "utf8");
const write = (rel: string, body: string) =>
  fs
    .mkdir(path.dirname(path.join(tmp, rel)), { recursive: true })
    .then(() => fs.writeFile(path.join(tmp, rel), body));

/** Poll until `fn` resolves truthy or the timeout elapses. */
async function waitFor(fn: () => Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  for (;;) {
    let ok = false;
    try {
      ok = await fn();
    } catch {
      ok = false;
    }
    if (ok) return;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agnos-watch-"));
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe("startWatch (per-domain watcher tree)", () => {
  it("detects agent directories created after watch starts", async () => {
    await write(
      "agnos.json",
      JSON.stringify({ schemaVersion: 1, harness: ["codex"], agents: { match: ["*.md"] } }),
    );
    const registry = await loadPlugins({ projectRoot: tmp, logger: createLogger({ quiet: true }) });
    const ac = new AbortController();
    const done = startWatch(registry, OPTS, ctxFor(tmp), undefined, ac.signal);
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await write(
        ".agnos/agents/new-local.md",
        "---\nname: new-local\ndescription: Local\n---\nBody\n",
      );
      await write(
        "store/agents/new-global.md",
        "---\nname: new-global\ndescription: Global\n---\nBody\n",
      );
      await waitFor(async () =>
        (await read(`.codex/agents/${encodeAgentId("new-local")}.toml`)).includes("new-local"),
      );
      await waitFor(async () =>
        (await read(`.codex/agents/${encodeAgentId("new-global")}.toml`)).includes("new-global"),
      );
    } finally {
      ac.abort();
      await done;
    }
  });
  it("reconciles project and global agents on file and match changes", async () => {
    await write(
      "agnos.json",
      JSON.stringify({ schemaVersion: 1, harness: ["codex"], agents: { match: [] } }),
    );
    await write(
      ".agnos/agents/local.md",
      "---\nname: local\ndescription: Local\n---\nFirst body\n",
    );
    await write(
      "store/agents/global.md",
      "---\nname: global\ndescription: Global\n---\nFirst global\n",
    );
    const localOutput = `.codex/agents/${encodeAgentId("local")}.toml`;
    const globalOutput = `.codex/agents/${encodeAgentId("global")}.toml`;
    const registry = await loadPlugins({ projectRoot: tmp, logger: createLogger({ quiet: true }) });
    const ac = new AbortController();
    const done = startWatch(registry, OPTS, ctxFor(tmp), undefined, ac.signal);
    try {
      await waitFor(async () => (await read(localOutput)).includes("First body"));
      await expect(read(globalOutput)).rejects.toThrow();
      await write(
        ".agnos/agents/local.md",
        "---\nname: local\ndescription: Local\n---\nSecond body\n",
      );
      await waitFor(async () => (await read(localOutput)).includes("Second body"));
      await write(
        "agnos.json",
        JSON.stringify({ schemaVersion: 1, harness: ["codex"], agents: { match: ["*.md"] } }),
      );
      await waitFor(async () => (await read(globalOutput)).includes("First global"));
      await write(
        "store/agents/global.md",
        "---\nname: global\ndescription: Global\n---\nSecond global\n",
      );
      await waitFor(async () => (await read(globalOutput)).includes("Second global"));
      await fs.rm(path.join(tmp, ".agnos/agents/local.md"));
      await waitFor(async () => !(await fs.stat(path.join(tmp, localOutput)).catch(() => null)));
      await write(
        "agnos.json",
        JSON.stringify({ schemaVersion: 1, harness: ["codex"], agents: { match: [] } }),
      );
      await waitFor(async () => !(await fs.stat(path.join(tmp, globalOutput)).catch(() => null)));
    } finally {
      ac.abort();
      await done;
    }
  });
  it("regenerates the docs index when a doc is created, edited, or removed", async () => {
    await write("agnos.json", JSON.stringify({ schemaVersion: 1, docs: { dir: ".agnos/docs" } }));
    await write(".agnos/docs/one.md", "---\ntitle: One\ndescription: first\n---\nbody\n");

    const registry = await loadPlugins({ projectRoot: tmp, logger: createLogger({ quiet: true }) });
    const ac = new AbortController();
    const done = startWatch(registry, OPTS, ctxFor(tmp), "docs", ac.signal);
    try {
      // initial paint
      await waitFor(async () => (await read(".agnos/docs/index.md")).includes("One"));

      // create a second doc → index picks it up
      await write(".agnos/docs/two.md", "---\ntitle: Two\ndescription: second\n---\nbody\n");
      await waitFor(async () => (await read(".agnos/docs/index.md")).includes("Two"));

      // remove it → index drops it
      await fs.rm(path.join(tmp, ".agnos/docs/two.md"));
      await waitFor(async () => !(await read(".agnos/docs/index.md")).includes("Two"));
    } finally {
      ac.abort();
      await done;
    }
  });

  it("regenerates the complete rules artifact when a source changes", async () => {
    await write(
      "agnos.json",
      JSON.stringify({
        schemaVersion: 1,
        rules: { dir: ".", fragments: { "./AGENTS.md": ["./frag/sec.md"] } },
      }),
    );
    await write("frag/sec.md", "---\ntitle: Security\n---\nv1 body\n");

    const registry = await loadPlugins({ projectRoot: tmp, logger: createLogger({ quiet: true }) });
    const ac = new AbortController();
    const done = startWatch(registry, OPTS, ctxFor(tmp), "rules", ac.signal);
    try {
      await waitFor(async () => (await read("AGENTS.md")).includes("v1 body"));

      // edit the source → complete artifact updates
      await write("frag/sec.md", "---\ntitle: Security\n---\nv2 body\n");
      await waitFor(async () => {
        const out = await read("AGENTS.md");
        return out.includes("v2 body") && !out.includes("v1 body");
      });
      expect(await read("AGENTS.md")).toBe("v2 body\n");
    } finally {
      ac.abort();
      await done;
    }
  });
});

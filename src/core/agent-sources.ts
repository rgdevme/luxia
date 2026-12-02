import fs from "node:fs/promises";
import path from "node:path";
import { load } from "js-yaml";
import picomatch from "picomatch";
import type { AgnosConfig, ResolvedAgent, ResolveContext } from "./types/public.js";
import { hasGlobPattern, normalizeRelativePath, walkEntries } from "./glob.js";

export const DEFAULT_LOCAL_AGENTS_DIR = ".agnos/agents";

export function resolveAgentDirectories(
  config: AgnosConfig,
  ctx: Pick<ResolveContext, "projectRoot" | "storeDir">,
): { project: string; global: string } {
  return {
    project: path.resolve(ctx.projectRoot, config.agents?.dir ?? DEFAULT_LOCAL_AGENTS_DIR),
    global: path.join(ctx.storeDir, "agents"),
  };
}

function matchesGlobal(relativePath: string, patterns: readonly string[]): boolean {
  const candidate = normalizeRelativePath(relativePath);
  return patterns.some((pattern) => {
    const normalized = normalizeRelativePath(pattern);
    if (!hasGlobPattern(normalized)) {
      return candidate === normalized || candidate.startsWith(`${normalized}/`);
    }
    return picomatch.isMatch(candidate, normalized, {
      dot: true,
      posixSlashes: true,
      nonegate: true,
    });
  });
}

/** Discover selected source files without reading metadata or touching native output. */
export async function resolveAgentSources(
  config: AgnosConfig,
  ctx: Pick<ResolveContext, "projectRoot" | "storeDir">,
): Promise<ResolvedAgent[]> {
  const directories = resolveAgentDirectories(config, ctx);
  const selected = new Map<string, ResolvedAgent>();
  const patterns = config.agents?.match ?? [];
  for (const origin of ["global", "project"] as const) {
    const root = directories[origin];
    for (const entry of await walkEntries(root)) {
      if (entry.kind !== "file" || !entry.relativePath.toLowerCase().endsWith(".md")) continue;
      if (origin === "global" && !matchesGlobal(entry.relativePath, patterns)) continue;
      const id = entry.relativePath.slice(0, -3);
      selected.set(id, { id, file: entry.absolutePath, origin });
    }
  }
  return [...selected.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Parse shared frontmatter and replace complete fields with one harness's overrides. */
export async function resolveAgentMetadata(
  source: ResolvedAgent,
  harnessId: string,
): Promise<ResolvedAgent> {
  try {
    const raw = await fs.readFile(source.file, "utf8");
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
    if (!frontmatter) throw new Error("add YAML frontmatter delimited by --- lines");
    const data = load(frontmatter[1] ?? "") ?? {};
    if (typeof data !== "object" || Array.isArray(data)) {
      throw new Error("frontmatter must be a YAML mapping");
    }
    const { harness, ...shared } = data as Record<string, unknown>;
    let override: Record<string, unknown> = {};
    if (harness !== undefined) {
      if (!harness || typeof harness !== "object" || Array.isArray(harness)) {
        throw new Error('frontmatter field "harness" must be a mapping');
      }
      const selected = (harness as Record<string, unknown>)[harnessId];
      if (selected !== undefined) {
        if (!selected || typeof selected !== "object" || Array.isArray(selected)) {
          throw new Error(`frontmatter field "harness.${harnessId}" must be a mapping`);
        }
        override = selected as Record<string, unknown>;
      }
    }
    let metadata: Record<string, unknown> = { ...shared };
    for (const [key, value] of Object.entries(override)) {
      if (value === null) {
        const { [key]: _removed, ...remaining } = metadata;
        metadata = remaining;
      } else metadata[key] = value;
    }
    return { ...source, metadata, instructions: raw.slice(frontmatter[0].length) };
  } catch (error) {
    return { ...source, parseError: (error as Error).message.split("\n", 1)[0] };
  }
}

/** Hex preserves every path component and stays distinct on case-insensitive filesystems. */
export function encodeAgentId(id: string): string {
  return Buffer.from(id, "utf8").toString("hex");
}

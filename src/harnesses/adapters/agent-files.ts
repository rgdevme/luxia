import fs from "node:fs/promises";
import path from "node:path";
import type { MaterializeContext, ResolvedAgent } from "../../core/types/public.js";
import { encodeAgentId } from "../../core/agent-sources.js";
import { writeIfChanged } from "./shared.js";

export const AGENT_OWNER_MARK = "agnos:managed-agent";

async function isOwned(file: string): Promise<boolean> {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat?.isFile()) return false;
  const content = await fs.readFile(file, "utf8");
  return (
    /^# agnos:managed-agent\r?\n/.test(content) ||
    /^---\r?\n[\s\S]*?\r?\n---\r?\n<!-- agnos:managed-agent -->\r?\n/.test(content)
  );
}

export async function removeOwnedAgentFiles(
  relativeDirectory: string,
  extension: string,
  ctx: MaterializeContext,
  retain: ReadonlySet<string> = new Set(),
): Promise<void> {
  const directory = path.resolve(ctx.projectRoot, relativeDirectory);
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.name.endsWith(extension) || retain.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (!(await isOwned(file))) continue;
    if (ctx.dryRun) {
      ctx.logger.info(`would: remove ${path.relative(ctx.projectRoot, file)}`);
    } else {
      await fs.rm(file);
    }
  }
}

export async function renderAgentFiles(
  agents: ResolvedAgent[],
  relativeDirectory: string,
  extension: string,
  serialize: (agent: ResolvedAgent) => string,
  ctx: MaterializeContext,
): Promise<void> {
  const retained = new Set<string>();
  for (const agent of agents) {
    const filename = `${encodeAgentId(agent.id)}${extension}`;
    retained.add(filename);
    if (agent.parseError || !agent.metadata) {
      continue;
    }
    const file = path.resolve(ctx.projectRoot, relativeDirectory, filename);
    const existing = await fs.lstat(file).catch(() => null);
    if (existing && !(await isOwned(file))) {
      ctx.logger.warn(`${ctx.harnessId}: agent "${agent.id}" conflicts with unowned ${file}`);
      continue;
    }
    let content: string;
    try {
      content = serialize(agent);
    } catch (error) {
      ctx.logger.warn(
        `${ctx.harnessId}: agent "${agent.id}" cannot translate ${agent.file}: ${(error as Error).message}`,
      );
      continue;
    }
    await writeIfChanged(file, content, ctx, path.relative(ctx.projectRoot, file));
  }
  await removeOwnedAgentFiles(relativeDirectory, extension, ctx, retained);
}

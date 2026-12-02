import fs from "node:fs/promises";
import path from "node:path";
import type { CommandContext } from "../../core/types/public.js";
import { readConfigOrDefault } from "../../core/config.js";
import { describeRepositoryRequest } from "../source-description.js";

export async function runSkillsList(ctx: CommandContext): Promise<void> {
  const config = await readConfigOrDefault(ctx.configPath);
  const root = path.resolve(ctx.projectRoot, config.skills?.dir ?? ".agnos/skills");
  const local = new Map<string, string>();
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(root, entry.name);
    if (await fs.stat(path.join(directory, "SKILL.md")).catch(() => null)) {
      local.set(entry.name, directory);
    }
  }
  const sources = config.skills?.sources ?? {};
  const names = [...new Set([...Object.keys(sources), ...local.keys()])].sort();
  if (names.length === 0) {
    ctx.logger.info("no skill sources are configured");
    return;
  }
  for (const name of names) {
    const directory = local.get(name);
    const request = sources[name];
    const origin = directory
      ? `local: ${directory}`
      : request
        ? `repository: ${describeRepositoryRequest(request)}`
        : "";
    ctx.logger.info({ message: name, status: origin });
  }
}

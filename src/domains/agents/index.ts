import fs from "node:fs/promises";
import path from "node:path";
import type { CommandContext, CommandSpec, Domain, HarnessAdapter } from "../../core/index.js";
import { readConfigOrDefault } from "../../core/index.js";
import { resolveAgentSources } from "../../core/agent-sources.js";
import { formatAgentDiagnostic, validateAgentForHarness } from "../../core/agent-metadata.js";
import { harnessById } from "../../harnesses/adapters/index.js";

function selectedIds(value: unknown): Set<string> | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return new Set(
    value
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

async function runAgentsList(ctx: CommandContext): Promise<void> {
  const config = await readConfigOrDefault(ctx.configPath);
  const sources = await resolveAgentSources(config, ctx);
  if (sources.length === 0) {
    ctx.logger.info("no agent sources are enabled");
    return;
  }
  for (const source of sources) {
    ctx.logger.info({ message: source.id, status: `${source.origin}: ${source.file}` });
  }
}

async function runAgentsCheck(ctx: CommandContext): Promise<void> {
  const config = await readConfigOrDefault(ctx.configPath);
  const selected = selectedIds(ctx.flags["agents"]);
  const sources = (await resolveAgentSources(config, ctx)).filter(
    (source) => !selected || selected.has(source.id),
  );
  if (selected) {
    const present = new Set(sources.map((source) => source.id));
    const missing = [...selected].filter((id) => !present.has(id));
    if (missing.length > 0) ctx.logger.warn(`agent sources not enabled: ${missing.join(", ")}`);
  }
  const requested = ctx.flags["harness"];
  const ids = typeof requested === "string" ? [requested] : (config.harness ?? []);
  const harnesses = ids.map((id) => harnessById(id));
  const unknown = ids.filter((_id, index) => !harnesses[index]);
  if (unknown.length > 0) throw new Error(`unknown harness: ${unknown.join(", ")}`);
  if (sources.length === 0 || harnesses.length === 0) {
    ctx.logger.info("no agent sources or harnesses to check");
    return;
  }
  let count = 0;
  for (const source of sources) {
    for (const harness of harnesses as HarnessAdapter[]) {
      const { diagnostics } = await validateAgentForHarness(source, harness);
      for (const finding of diagnostics) {
        count++;
        ctx.logger.warn({
          message: formatAgentDiagnostic(finding),
          status: finding.file,
        });
      }
    }
  }
  if (count === 0)
    ctx.logger.success(`checked ${sources.length} agent source${sources.length === 1 ? "" : "s"}`);
}

const listCommand: CommandSpec = {
  name: "ls",
  description: "List effective project and enabled global agent sources",
  run: runAgentsList,
};

const agentsDomain: Domain = {
  id: "agents",
  description: "Select manually authored agent definitions for harnesses",
  kind: "writer",
  priority: 70,
  color: "yellow",
  commands: {
    ls: listCommand,
    list: { ...listCommand, name: "list" },
    check: {
      name: "check",
      description: "Check effective agent metadata against configured or selected harnesses",
      flags: [
        { name: "agents", type: "string", description: "comma-separated source ids" },
        { name: "harness", type: "string", description: "harness id to check" },
      ],
      run: runAgentsCheck,
    },
  },
  async watchPaths(config, ctx) {
    const project = config.agents?.dir ?? ".agnos/agents";
    const paths = [path.resolve(ctx.projectRoot, project), path.join(ctx.storeDir, "agents")];
    for (const directory of paths) {
      try {
        await fs.mkdir(directory, { recursive: true });
      } catch (error) {
        ctx.logger.warn(`cannot watch agent sources at ${directory}: ${(error as Error).message}`);
      }
    }
    return paths;
  },
};

export { agentsDomain };
export default agentsDomain;

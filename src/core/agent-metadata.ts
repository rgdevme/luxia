import type {
  AgentMetadataDiagnostic,
  AgentMetadataValidationInput,
  HarnessAdapter,
  ResolvedAgent,
} from "./types/public.js";
import { resolveAgentMetadata } from "./agent-sources.js";

export function agentDiagnostic(
  harnessId: string,
  input: AgentMetadataValidationInput,
  field: string,
  message: string,
): AgentMetadataDiagnostic {
  return {
    code: `agent-metadata-${field.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`,
    harnessId,
    agentId: input.id,
    file: input.file,
    field,
    message,
  };
}

export function formatAgentDiagnostic(finding: AgentMetadataDiagnostic): string {
  const field = finding.field ? `field "${finding.field}": ` : "";
  return `${finding.harnessId}: agent "${finding.agentId}" ${field}${finding.message}`;
}

export function validateRequiredAgentFields(
  harnessId: string,
  input: AgentMetadataValidationInput,
): AgentMetadataDiagnostic[] {
  return (["name", "description"] as const).flatMap((field) => {
    const value = input.metadata[field];
    return typeof value === "string" && value.trim()
      ? []
      : [agentDiagnostic(harnessId, input, field, `set a non-empty string for "${field}"`)];
  });
}

export async function validateAgentForHarness(
  source: ResolvedAgent,
  harness: HarnessAdapter,
): Promise<{ agent: ResolvedAgent; diagnostics: AgentMetadataDiagnostic[] }> {
  const agent = await resolveAgentMetadata(source, harness.id);
  if (agent.parseError || !agent.metadata) {
    return {
      agent,
      diagnostics: [
        {
          code: "agent-metadata-parse",
          harnessId: harness.id,
          agentId: source.id,
          file: source.file,
          message: `fix agent definition: ${agent.parseError ?? "metadata unavailable"}`,
        },
      ],
    };
  }
  try {
    const diagnostics = await harness.validateAgentMetadata({
      id: agent.id,
      file: agent.file,
      metadata: agent.metadata,
      instructions: agent.instructions ?? "",
    });
    if (!Array.isArray(diagnostics)) throw new Error("validator must return diagnostics");
    return { agent, diagnostics };
  } catch (error) {
    return {
      agent,
      diagnostics: [
        {
          code: "agent-metadata-validator-failed",
          harnessId: harness.id,
          agentId: agent.id,
          file: agent.file,
          message: `validator failed: ${(error as Error).message}; check the harness adapter`,
        },
      ],
    };
  }
}

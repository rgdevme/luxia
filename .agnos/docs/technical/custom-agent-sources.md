---
type: Technical Doc
title: Agent Sources and Harness Rendering
description: How Agnos selects authored agent definitions, validates metadata, and reconciles native harness files.
resource: ""
tags: [agents, harnesses, validation, configuration]
timestamp: 2026-10-26T00:00:00Z
---

# Agent Sources and Harness Rendering

## Sources and selection

The [project configuration](../../../agnos.json) may specify a project agent directory and inclusion patterns for the global agent directory. The project directory defaults to the path in [agent source resolution](../../../src/core/agent-sources.ts). The global directory is fixed beneath the resolved Agnos store. Project definitions are always selected. Global definitions are selected only when their relative Markdown paths match an inclusion pattern. An omitted or empty match list selects no global definitions.

Definitions are discovered recursively. Their relative path without the Markdown extension is the logical id. A project definition with the same id takes precedence over a global definition. Selection does not depend on whether metadata is valid. Definitions are maintained by editing files and match patterns; Agnos does not acquire them from repositories or record them in the skill lock.

## Metadata and validation

Each source has YAML frontmatter and a Markdown instruction body. Shared frontmatter supplies the common metadata. A harness keyed override replaces complete fields for that harness; a null override removes a field. The override container is omitted from generated files. The body supplies the agent instructions, including the Codex developer instructions.

The [agent metadata coordinator](../../../src/core/agent-metadata.ts) parses and merges metadata, then delegates compatibility checks to each harness adapter. Findings identify the source and harness and are advisory. `agents check` can inspect effective definitions for configured harnesses or one explicitly selected harness. Syntax errors that prevent translation retain the previous generated file for that source. Validation does not guarantee that a harness can execute the agent successfully.

## Reconciliation and inspection

The harness reader generates native project definitions for the three built-in harnesses. Generated files carry a format-compatible ownership marker. Agnos skips unchanged content, preserves unowned native files, and removes only owned outputs when a definition is no longer selected or a harness is disabled. Watch mode tracks both source directories and configuration changes.

The `ls` and `list` commands in the agents, skills, references, and MCP domains report effective declared sources. They read project configuration and authored source directories without acquiring repositories or inspecting generated harness files. Source listings omit secret-bearing MCP settings and redact credentials in repository URLs. The [harness boundary decision](../technical-decisions/harness-boundaries.md) records the scope of this domain.

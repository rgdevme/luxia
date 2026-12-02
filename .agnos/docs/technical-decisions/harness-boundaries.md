---
type: Technical Decision
title: Repository Configuration and Harness Boundaries
description: Defines Agnos ownership for repository content, authored agents, harness translation, and harness-specific runtime configuration.
resource: ""
tags: [architecture, harnesses, skills, agents, mcp]
timestamp: 2026-10-26T00:00:00Z
---

# Repository Configuration and Harness Boundaries

## Decision

Agnos maintains repository-bound environment configuration: rules, docs, skills, repository references, authored agents, and MCP declarations. The `harness` domain renders that content for configured harnesses. Harness adapters own native file formats and metadata compatibility checks.

Hooks and permissions remain harness-specific configuration. Agnos does not normalize, import, render, or remove them. Existing native hook and permission files are preserved during rendering and harness cleanup. MCP remains in scope because Agnos uses one shared declaration and adapters translate it to each harness format.

The [agents domain](../technical/custom-agent-sources.md) reads manually authored project definitions and selected global definitions. Global selection is opt-in through inclusion patterns. Project definitions take precedence by logical id. Agnos does not acquire agent definitions or normalize the full set of harness-specific metadata fields. OpenCode, Hermes, and Pi adapters are deferred.

## Consequences

- Harness selection uses `harness`. Legacy `agents` arrays receive a manual cutover error; the new `agents` object configures authored definitions.
- Hook declarations are removed from Agnos configuration and commands. Existing native hooks stay in place for users to manage directly.
- Each harness adapter owns its compatibility rules. Skill and agent findings are warnings and never block installation or enablement.
- Core coordinates validation and rendering without maintaining a catalog of every harness-specific metadata property.

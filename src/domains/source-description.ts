import type { RepositoryRequest } from "../core/types/public.js";

export function redactSource(source: string): string {
  return source.replace(/:\/\/[^/@]+@/g, "://***@").replace(/[?#].*$/, "");
}

export function describeRepositoryRequest(request: RepositoryRequest): string {
  const fields = [redactSource(request.source)];
  if (request.glob) fields.push(`glob=${request.glob}`);
  if (request.branch) fields.push(`branch=${request.branch}`);
  if (request.commit) fields.push(`commit=${request.commit}`);
  return fields.join(" ");
}

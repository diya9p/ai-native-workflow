"use client";

import { parseModelRef } from "@anw/engine/models";
import type { WorkflowDefinition } from "@anw/engine";
import { useEffect, useState } from "react";
import type { AiProviders } from "./api";
import { api } from "./api";

let cache: Promise<AiProviders | null> | undefined;

/** Which AI providers the signed-in user can use right now. Fetched once per page load. */
export function useAiProviders(): AiProviders | null {
  const [value, setValue] = useState<AiProviders | null>(null);
  useEffect(() => {
    cache ??= api.providers().catch(() => null);
    let live = true;
    void cache.then((v) => live && setValue(v));
    return () => {
      live = false;
    };
  }, []);
  return value;
}

/** Call after the user changes their keys, so pickers fetch the new state. */
export function refreshAiProviders() {
  cache = undefined;
}

/** Fetches (or reuses) the provider state outside React, e.g. before creating a workflow. */
export function loadAiProviders(): Promise<AiProviders | null> {
  cache ??= api.providers().catch(() => null);
  return cache;
}

/** Whether the user can run this model now (own key, or free calls on the server's key). */
export function usableModel(ref: string, ai: AiProviders): boolean {
  try {
    return !!ai.providers[parseModelRef(ref).provider];
  } catch {
    return false;
  }
}

/**
 * Points AI steps whose provider the user can't use at their default model,
 * so a template made with Claude still runs for someone who only has Gemini.
 */
export function withUsableModels(definition: WorkflowDefinition, ai: AiProviders | null): WorkflowDefinition {
  if (!ai?.defaultModel) return definition;
  const fallback = ai.defaultModel;
  return {
    ...definition,
    nodes: definition.nodes.map((n) =>
      typeof n.params.model === "string" && !usableModel(n.params.model, ai) ? { ...n, params: { ...n.params, model: fallback } } : n,
    ),
  };
}

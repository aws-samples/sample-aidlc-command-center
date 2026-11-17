// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Value formatters. There is deliberately no esc() here: these return plain
// strings that JSX interpolates as text nodes, so React does the escaping.
// Reintroducing manual escaping would double-encode.

export const num = (value: unknown): string => Number(value || 0).toLocaleString();

/** Date and time. The common case, from eight of the vanilla modules. */
export const date = (value: unknown): string =>
  value ? new Date(value as string).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Not recorded";

/**
 * Day only, no time and no empty guard, so an absent value yields
 * "Invalid Date" exactly as before. From timeline-options.js, which is the
 * only module that formats dates this way.
 */
export const shortDate = (value: unknown): string =>
  new Date(value as string).toLocaleDateString([], { month: "short", day: "numeric" });

// The vanilla app had three different words() implementations and they are not
// interchangeable: the lowercasing one turns STAGE_COMPLETED into "Stage
// Completed", the others leave it as "STAGE COMPLETED". Picking the wrong one
// silently changes text on screen, so each variant below names the modules it
// came from. Match the source file you are porting.

/** Lowercases first. From repository-app.js and attention-view.js. */
export const words = (value: unknown): string =>
  value ? String(value).toLowerCase().replace(/[-_]+/g, " ").replace(/(^|\s)\S/g, s => s.toUpperCase()) : "Not recorded";

/** Keeps existing case; "Not recorded" when empty. From initiatives-view.js and portfolio-views.js. */
export const wordsKeepingCase = (value: unknown): string =>
  value ? String(value).replace(/[-_]+/g, " ").replace(/(^|\s)\S/g, s => s.toUpperCase()) : "Not recorded";

/**
 * Keeps existing case; empty string when empty. From delivery-view.js,
 * intent-views.js, learnings-layouts.js, learnings-view.js,
 * timeline-options.js and usage-view.js.
 */
export const wordsOrBlank = (value: unknown): string =>
  String(value || "").replace(/[-_]+/g, " ").replace(/(^|\s)\S/g, s => s.toUpperCase());

export const phaseNames: Record<string, string> = {
  initialization: "Initialization", ideation: "Ideation", inception: "Inception",
  construction: "Construction", operation: "Operation",
};

export const stateNames: Record<string, string> = {
  in_progress: "In progress", awaiting_approval: "Awaiting decision", blocked: "Blocked",
  revising: "Revising", parked: "Paused", completed: "Completed", archived: "Archived",
  unknown: "Needs verification",
};

export const stateColors: Record<string, string> = {
  in_progress: "blue", awaiting_approval: "amber", blocked: "red", revising: "amber",
  parked: "gray", completed: "green", archived: "gray", unknown: "amber",
};

export const stateLabel = (state: string): string => stateNames[state] ?? words(state);
export const phaseLabel = (phase: string): string => phaseNames[phase] ?? words(phase);
export const stateColor = (state: string): string => stateColors[state] || "gray";
export const shortSha = (sha: string | undefined): string => sha?.slice(0, 8) ?? "";

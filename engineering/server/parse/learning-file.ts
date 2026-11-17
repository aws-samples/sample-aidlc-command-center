// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { parseLearnings } from "./learnings";
import { parseStageMemory } from "./memory";
import type { LearningKind, LearningCategory, LearningScope } from "../../../shared/learnings-export";

export interface ParsedLearning {
  kind: LearningKind; category: LearningCategory; stage: string | null;
  cid: string | null; learnedOn: string | null; text: string; line: number;
}
const noteCategories = {
  interpretations: "interpretation", deviations: "deviation", tradeoffs: "tradeoff", openQuestions: "open_question",
} as const;

/** The Learnings parsers with source-line provenance, shared by both exports and Portfolio collection. */
export function parseLearningFile(text: string, scope: LearningScope, stage: string | null): ParsedLearning[] {
  const entries: ParsedLearning[] = [], lines = text.split("\n");
  let heading = "", practice: "mandated" | "forbidden" | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!, trimmed = line.trim(), lineNumber = index + 1;
    if (scope !== "stage") {
      for (const rule of parseLearnings({ memory: line })) entries.push({
        kind: "rule", category: "rule", text: rule.text, stage: rule.stage,
        cid: rule.cid, learnedOn: rule.date, line: lineNumber,
      });
      if (scope === "team" || scope === "project") {
        const h = /^##\s+(.*)$/.exec(trimmed);
        if (h) {
          const title = h[1]!.toLowerCase();
          practice = title.startsWith("mandated") ? "mandated" : title.startsWith("forbidden") ? "forbidden" : null;
        }
        if (/^---/.test(trimmed)) practice = null;
        if (practice && (/^(never|always)\b/i.test(trimmed) || trimmed.startsWith("- "))) entries.push({
          kind: "practice", category: practice, text: trimmed.replace(/^- /, ""),
          stage: null, cid: null, learnedOn: null, line: lineNumber,
        });
      }
    } else {
      if (/^##\s+/.test(line)) heading = line;
      if (!/^- /.test(line)) continue;
      const notes = parseStageMemory(`${heading}\n${line}`);
      for (const key of Object.keys(noteCategories) as Array<keyof typeof noteCategories>) {
        for (const text of notes[key]) entries.push({
          kind: "note", category: noteCategories[key], text, stage, cid: null, learnedOn: null, line: lineNumber,
        });
      }
    }
  }
  return entries;
}

// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
export type Directive = Record<string, any> & { kind: string };
export type EngineCall = { args: string[]; code: number; stdout: string; stderr: string };

/** The engine was driven the way the installed AI-DLC documents, and refused or answered unexpectedly. */
export class InterfaceChanged extends Error {
  constructor(public step: string, message: string, public call: EngineCall | null = null) {
    super(`${step}: ${message}`);
  }
}

/** The run was interrupted (Ctrl-C / SIGTERM) while the engine was running; not an AI-DLC interface change. */
export class Interrupted extends Error {
  constructor(public step: string) { super(`${step}: interrupted by a signal`); }
}

/** Split a printed engine command into argv, keeping quoted words together. */
export function tokenize(command: string): string[] {
  const words = (command.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map(word => word.replace(/^(['"])(.*)\1$/s, "$2"));
  return words[0] === "aidlc" && words[1] === "engine" ? words.slice(2) : words;
}

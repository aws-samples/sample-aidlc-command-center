// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
export function redactText(value: string): string {
  return value
    .replace(/"((?:password|secret|token|(?:access|refresh|id)[_-]?token|api[_-]?key))"(\s*:\s*)"(?:\\.|[^"\\])*"/gi, '"$1"$2"[redacted]"')
    .replace(/(?:AKIA|ASIA)[A-Z0-9]{16}/g, "[redacted]")
    .replace(/(?:gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+)/gi, "[redacted]")
    .replace(/\b(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted]");
}
export function safeDocument(value: string): string {
  // Preserve source line numbers and indentation.
  return value.replace(/\r\n/g, "\n").split("\n").map(line =>
    redactText(line.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ""))
  ).join("\n");
}

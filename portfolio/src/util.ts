// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { MAX_INPUT_BYTES } from "./model.ts";

export const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const uid = (prefix = "") => prefix + randomUUID();
export const now = () => new Date().toISOString();
export function canonical(value: unknown): string {
  if (value === undefined) throw new Error("Undefined is not portable JSON");
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
}
export function iso(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59 || Number(value.slice(17, 19)) > 59) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
}
export function duration(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const d = Date.parse(end) - Date.parse(start);
  return Number.isSafeInteger(d) && d >= 0 ? d : null;
}
export function intervalUnion(rows: Array<{ start: string | null; end: string | null }>): number {
  const intervals = rows.filter(r => duration(r.start, r.end) !== null).map(r => [Date.parse(r.start!), Date.parse(r.end!)]).sort((a, b) => a[0] - b[0]);
  let total = 0, end = -Infinity;
  for (const [a, b] of intervals) { total += Math.max(0, b - Math.max(a, end)); end = Math.max(end, b); }
  return total;
}
export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
export function fail(code: string, message: string, status = 400): never { throw new AppError(code, message, status); }
export function assertRegularChain(path: string) {
  const absolute = resolve(path);
  let cursor = parse(absolute).root;
  for (const part of absolute.slice(cursor.length).split("/").filter(Boolean)) {
    cursor = join(cursor, part);
    if (lstatSync(cursor).isSymbolicLink()) fail("symlink", "Symlinked inputs are not supported. Register a regular file or directory.");
  }
}
// Snapshot one regular file without following symlinks or blocking on a FIFO.
// A changing/replaced file is retried by the watcher; no partial snapshot is published.
export function stableRead(path: string, limit = MAX_INPUT_BYTES): Buffer {
  assertRegularChain(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd);
    if (!before.isFile()) fail("not_regular", "Input must be a regular file.");
    if (before.size > limit) fail("input_too_large", `Input exceeds the ${limit} byte limit.`);
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) fail("input_changed", "Input changed during capture. Retry after the current write.");
      offset += count;
    }
    const after = fstatSync(fd), pathAfter = lstatSync(path);
    if (before.ino !== pathAfter.ino || before.dev !== pathAfter.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      fail("input_changed", "Input changed during capture. Retry after the current write.");
    }
    return bytes;
  } finally { closeSync(fd); }
}
export function atomicWrite(path: string, content: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID() + ".tmp";
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try { writeFileSync(fd, content); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temp, path);
}
export const readJSON = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
export function label(value: string, max = 180): string {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, max);
}
function redactText(value: string): string {
  return value
    .replace(/"((?:password|secret|token|(?:access|refresh|id)[_-]?token|api[_-]?key))"(\s*:\s*)"(?:\\.|[^"\\])*"/gi, '"$1"$2"[redacted]"')
    .replace(/(?:AKIA|ASIA)[A-Z0-9]{16}/g, "[redacted]")
    .replace(/(?:gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+)/gi, "[redacted]")
    .replace(/\b(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted]");
}
export function safeText(value: string, max = 512): string {
  return redactText(label(value, max));
}
export function safeDocument(value: string): string {
  // Keep line numbers and indentation intact in committed-file previews.
  return value.replace(/\r\n/g, "\n").split("\n").map(line =>
    redactText(line.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ""))
  ).join("\n");
}
export function safePath(value: string): string {
  let s = value.replace(/\\/g, "/").replace(/^<project-dir>\//, "");
  const aidlc = s.indexOf("/aidlc/");
  if (aidlc >= 0) s = s.slice(aidlc + 1);
  else if (/^(?:\/|[A-Za-z]:\/)/.test(s)) s = "<external>/" + hash(s).slice(0, 12);
  if (s.split("/").includes("..")) return "<restricted>/" + hash(s).slice(0, 12);
  return safeText(s);
}
export function csv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const keys = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    let t = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+@\-\t\r]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  return [keys.map(cell).join(","), ...rows.map(r => keys.map(k => cell(r[k])).join(","))].join("\r\n") + "\r\n";
}

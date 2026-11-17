// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { cpus, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { at, auditText, fixture, temp, type FixtureEvent } from "../tests/helpers.ts";
import { atomicWrite, hash } from "../src/util.ts";
import { parseAudit } from "../src/audit.ts";

const data = temp(), app = startServer({ data, port: 0, background: false });
const records: FixtureEvent[] = [{ type: "WORKFLOW_STARTED", second: 0 }, { type: "STAGE_STARTED", second: 1, fields: { Stage: "code-generation" } }];
for (let i = 0; i < 95; i++) records.push({ type: "HUMAN_TURN", second: i + 2 });
records.push({ type: "STAGE_COMPLETED", second: 100, fields: { Stage: "code-generation" } }, { type: "WORKFLOW_COMPLETED", second: 110 }, { type: "SESSION_ENDED", second: 111 });
const latencies: number[] = [];
const began = performance.now();
for (let i = 0; i < 1000; i++) {
  const s = fixture(records, "benchmark-" + i, "benchmark");
  const start = performance.now(); app.store.ingest(s); latencies.push(performance.now() - start);
}
const ingestionMs = performance.now() - began;
const portfolioMs: number[] = [], detailMs: number[] = [];
const url = app.server.url.toString(), ids = app.store.allSummaries({}, { name: "local", role: "admin", projects: ["*"] }).map(r => r.id);
await Promise.all(Array.from({ length: 5 }, async (_, client) => {
  for (let i = 0; i < 20; i++) {
    let start = performance.now();
    const list = await fetch(url + "api/runs?project=benchmark&page=" + ((i % 40) + 1)); await list.json();
    portfolioMs.push(performance.now() - start);
    start = performance.now();
    const detail = await fetch(url + "api/runs/" + ids[client * 100 + i]); await detail.json();
    detailMs.push(performance.now() - start);
  }
}));
const percentile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
const report = {
  at: new Date().toISOString(), environment: { platform: platform(), release: release(), cpu: cpus()[0].model, cpuCount: cpus().length, memoryGB: Math.round(totalmem() / 1024 ** 3), runtime: Bun.version },
  profile: { workflows: 1000, records: 100_000, concurrentReaders: 5, requestsPerView: 100, maxInputBytes: 32 * 1024 * 1024 },
  results: { ingestionMs, p95PackagePublicationMs: percentile(latencies, .95), p95PortfolioMs: percentile(portfolioMs, .95), p95DetailMs: percentile(detailMs, .95) },
  targetsMet: percentile(portfolioMs, .95) <= 3000 && percentile(detailMs, .95) <= 2000 && percentile(latencies, .95) <= 60_000,
  scope: "Local synthetic reference workload. Excludes human usability, installation timing, capture/transfer latency, TLS proxy, and customer identity-provider integration."
};
atomicWrite(join(import.meta.dir, "..", "qa", "performance.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
app.stop();
if (!report.targetsMet) process.exitCode = 1;

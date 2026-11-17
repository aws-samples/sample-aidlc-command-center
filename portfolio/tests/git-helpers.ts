// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../src/git-reader.ts";
import { temp } from "./helpers.ts";

export async function gitFixture(objectFormat = "sha1") {
  const root = temp(), repository = join(root, "source"), data = join(root, "dashboard");
  mkdirSync(repository);
  await git(["init", "--quiet", "--initial-branch=main", `--object-format=${objectFormat}`, repository]);
  const run = (args: string[], env?: Record<string, string>) => git(["-C", repository, "-c", "user.name=Test Builder", "-c", "user.email=builder@example.invalid", "-c", "commit.gpgsign=false", ...args], { env });
  const commit = async (message: string, files: Record<string, string | Uint8Array>, at?: string) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true }); writeFileSync(join(repository, path), content);
    }
    await run(["add", "--all"]);
    await run(["commit", "--quiet", "--no-verify", "--no-gpg-sign", "-m", message], at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : undefined);
    return (await run(["rev-parse", "HEAD"])).trim();
  };
  return { root, repository, data, run, commit };
}

// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { describe, expect, test } from "bun:test";
import { PendingStates, Sessions } from "../src/sessions.ts";

describe("sessions", () => {
  test("creates, reads, expires, and deletes sessions", () => {
    const sessions = new Sessions();
    const id = sessions.create({ kind: "token", id: "user", tokenSha256: "a".repeat(64), expires: Date.now() + 1000 });
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(sessions.get(id)?.kind).toBe("token");
    const old = sessions.create({ kind: "sso", provider: "p", subject: "s", name: "n", groups: [], expires: Date.now() - 1 });
    expect(sessions.get(old)).toBeNull();
    sessions.delete(id);
    expect(sessions.get(id)).toBeNull();
    expect(sessions.get(undefined)).toBeNull();
  });
  test("pending sign-ins are single use, expire, and are bounded", () => {
    const pending = new PendingStates(2), entry = (expires = Date.now() + 1000) => ({ provider: "p", verifier: "v", nonce: "n", binding: "b", expires });
    pending.put("a", entry());
    expect(pending.take("a")?.provider).toBe("p");
    expect(pending.take("a")).toBeNull();
    pending.put("old", entry(Date.now() - 1));
    expect(pending.take("old")).toBeNull();
    pending.put("1", entry()); pending.put("2", entry()); pending.put("3", entry());
    expect(pending.take("1")).toBeNull();
    expect(pending.take("2")).not.toBeNull();
    expect(pending.take("3")).not.toBeNull();
    expect(pending.take(null)).toBeNull();
  });
});

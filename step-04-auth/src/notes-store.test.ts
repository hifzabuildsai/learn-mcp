import { describe, expect, it } from "vitest";

import { MemoryKV } from "./memory-kv.js";
import { createNote, getNote, listNotes } from "./notes-store.js";
import { isAdmin, noteKvKey, type Tenant } from "./tenant.js";

function asKv(memory: MemoryKV): KVNamespace {
  return memory as unknown as KVNamespace;
}

describe("per-user notes in KV", () => {
  it("does not let one user read another user's note, even with the same note id", async () => {
    const kv = asKv(new MemoryKV());
    const alice = { orgId: "org-a", userId: "user-alice" };
    const bob = { orgId: "org-a", userId: "user-bob" };

    const created = await createNote(kv, alice, "Call Ali", "Wants a price list Friday");
    const aliceRead = await getNote(kv, alice, created.id);
    const bobRead = await getNote(kv, bob, created.id);

    expect(aliceRead?.title).toBe("Call Ali");
    expect(bobRead).toBeNull();
    expect(noteKvKey(alice.orgId, alice.userId, created.id)).toContain("org:org-a:user:user-alice:note:");
  });

  it("lists only the caller's prefix", async () => {
    const kv = asKv(new MemoryKV());
    const alice = { orgId: "org-a", userId: "user-alice" };
    const bob = { orgId: "org-b", userId: "user-bob" };

    await createNote(kv, alice, "Alice note", "body a");
    await createNote(kv, bob, "Bob note", "body b");

    const aliceList = await listNotes(kv, alice, "created_desc", 50);
    const bobList = await listNotes(kv, bob, "created_desc", 50);

    expect(aliceList.total).toBe(1);
    expect(aliceList.notes[0]?.title).toBe("Alice note");
    expect(bobList.total).toBe(1);
    expect(bobList.notes[0]?.title).toBe("Bob note");
  });
});

describe("admin tool gate", () => {
  it("rejects members and allows admins", () => {
    const member: Tenant = { userId: "u1", orgId: "org-a", role: "member" };
    const admin: Tenant = { userId: "u2", orgId: "org-a", role: "admin" };
    expect(isAdmin(member)).toBe(false);
    expect(isAdmin(admin)).toBe(true);
  });
});
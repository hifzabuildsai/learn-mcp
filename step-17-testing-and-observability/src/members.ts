import type { Tenant } from "./tenant.js";

export type InviteRole = "member" | "admin";

const INVITE_DAYS = 7;

function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function inviteMember(
  db: D1Database,
  tenant: Tenant,
  email: string,
  role: InviteRole,
): Promise<{ invitationId: string } | { error: string }> {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) {
    return { error: "Enter a valid email address." };
  }

  const already = await db
    .prepare(
      `SELECT m.id FROM member m
       JOIN user u ON u.id = m.userId
       WHERE m.organizationId = ? AND lower(u.email) = ?
       LIMIT 1`,
    )
    .bind(tenant.orgId, normalized)
    .first();
  if (already) {
    return { error: "That person is already a member of this company." };
  }

  const pending = await db
    .prepare(
      `SELECT id FROM invitation
       WHERE organizationId = ? AND lower(email) = ? AND status = 'pending' AND expiresAt > ?
       LIMIT 1`,
    )
    .bind(tenant.orgId, normalized, new Date().toISOString())
    .first();
  if (pending) {
    return { error: "An open invitation already exists for that email." };
  }

  const invitationId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, createdAt, inviterId)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .bind(
      invitationId,
      tenant.orgId,
      normalized,
      role,
      daysFromNowIso(INVITE_DAYS),
      new Date().toISOString(),
      tenant.userId,
    )
    .run();

  return { invitationId };
}

export async function removeMember(
  db: D1Database,
  tenant: Tenant,
  email: string,
): Promise<{ removedUserId: string } | { error: string }> {
  const normalized = email.trim().toLowerCase();
  const row = await db
    .prepare(
      `SELECT m.id as memberId, m.userId as userId, m.role as role, u.email as email
       FROM member m
       JOIN user u ON u.id = m.userId
       WHERE m.organizationId = ? AND lower(u.email) = ?
       LIMIT 1`,
    )
    .bind(tenant.orgId, normalized)
    .first<{ memberId: string; userId: string; role: string; email: string }>();

  if (!row) {
    return { error: "Not found." };
  }
  if (row.userId === tenant.userId) {
    return { error: "You cannot remove yourself. Ask another admin." };
  }
  if (row.role === "owner") {
    const owners = await db
      .prepare(
        `SELECT count(*) as n FROM member WHERE organizationId = ? AND role = 'owner'`,
      )
      .bind(tenant.orgId)
      .first<{ n: number }>();
    if ((owners?.n ?? 0) <= 1) {
      return { error: "Cannot remove the last owner of the company." };
    }
  }

  await db.prepare("DELETE FROM member WHERE id = ?").bind(row.memberId).run();
  return { removedUserId: row.userId };
}

export type PendingInvitation = {
  id: string;
  organizationId: string;
  organizationName: string;
  role: string;
  expiresAt: string;
};

export async function pendingInvitationsForEmail(
  db: D1Database,
  email: string,
): Promise<PendingInvitation[]> {
  const result = await db
    .prepare(
      `SELECT i.id as id, i.organizationId as organizationId, o.name as organizationName,
              i.role as role, i.expiresAt as expiresAt
       FROM invitation i
       JOIN organization o ON o.id = i.organizationId
       WHERE lower(i.email) = ? AND i.status = 'pending' AND i.expiresAt > ?
       ORDER BY i.createdAt DESC`,
    )
    .bind(email.trim().toLowerCase(), new Date().toISOString())
    .all<PendingInvitation>();
  return result.results ?? [];
}

export async function acceptInvitation(
  db: D1Database,
  user: { id: string; email: string; emailVerified: number | boolean },
  invitationId: string,
): Promise<{ orgId: string } | { error: string }> {
  if (!user.emailVerified) {
    return { error: "Verify your email before accepting an invitation." };
  }

  const invite = await db
    .prepare(
      `SELECT id, organizationId, email, role, status, expiresAt
       FROM invitation WHERE id = ? LIMIT 1`,
    )
    .bind(invitationId)
    .first<{
      id: string;
      organizationId: string;
      email: string;
      role: string;
      status: string;
      expiresAt: string;
    }>();

  if (!invite || invite.status !== "pending") {
    return { error: "That invitation is not open." };
  }
  if (new Date(invite.expiresAt).getTime() < Date.now()) {
    return { error: "That invitation has expired." };
  }
  if (invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
    return { error: "This invitation was sent to a different email address." };
  }

  const already = await db
    .prepare("SELECT id FROM member WHERE userId = ? AND organizationId = ? LIMIT 1")
    .bind(user.id, invite.organizationId)
    .first();

  const now = new Date().toISOString();
  const statements = [
    db
      .prepare("UPDATE invitation SET status = 'accepted' WHERE id = ?")
      .bind(invitationId),
  ];
  if (!already) {
    statements.push(
      db
        .prepare(
          `INSERT INTO member (id, organizationId, userId, role, createdAt)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), invite.organizationId, user.id, invite.role || "member", now),
    );
  }
  await db.batch(statements);
  return { orgId: invite.organizationId };
}

-- Seeing the security deposits held and their refunds, and giving one back.
INSERT INTO "permissions" ("code", "module", "label", "description", "sort_order") VALUES
  ('security_deposit.read', 'Security deposits', 'View deposits held and refunds', 'What each customer has paid as a security deposit on Full cylinders, and every refund. Agency-wide for domestic.', 47),
  ('security_deposit.refund', 'Security deposits', 'Refund a deposit, or reverse a refund', 'For the office and owner: gives the deposit back when the cylinder returns. Also needs the view permission above.', 48)
ON CONFLICT ("code") DO NOTHING;

-- Owner and office only. The office is recognised by what it already does —
-- recording commercial invoices for the field staff who made them — never by a
-- role name. A role that only records its own rounds gets neither.
CREATE TEMP TABLE "_release_grants" AS
SELECT r."id" AS role_id, p."id" AS permission_id, p."code"
FROM "roles" r
JOIN "permissions" p ON p."code" IN ('security_deposit.read', 'security_deposit.refund')
WHERE (
    r."is_system"
    OR EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'commercial_sale.record_for_others')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "role_permissions" rp
    WHERE rp."role_id" = r."id" AND rp."permission_id" = p."id"
  );

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT role_id, permission_id FROM "_release_grants";

-- Every RBAC change is audited, this one included.
INSERT INTO "rbac_audit_logs" ("action", "actor_name", "role_id", "role_name", "added", "removed")
SELECT 'ROLE_UPDATED', 'Migration: security deposit permissions', r."id", r."name",
       array_agg(g."code" ORDER BY g."code"), ARRAY[]::TEXT[]
FROM "_release_grants" g JOIN "roles" r ON r."id" = g.role_id
GROUP BY r."id", r."name";

DROP TABLE "_release_grants";

-- The permissions this release adds: recording commercial invoices for any
-- field staff, the field staff report's scope pair, and the activity log.
INSERT INTO "permissions" ("code", "module", "label", "description", "sort_order") VALUES
  ('commercial_sale.record_for_others', 'Commercial sales', 'Record invoices for any field staff', 'For the office: picks which field staff made each invoice. Without it, a user is recorded as the field staff on every invoice they add.', 36),
  ('report.field_staff.own', 'Reports', 'Field staff report: own day only', 'For field staff: cylinders out, empties back and money collected on their own rounds.', 60),
  ('report.field_staff.all', 'Reports', 'Field staff report: every field staff', 'For the office and owner: every field staff''s day, day by day.', 61),
  ('activity_log.read', 'Activity log', 'View the activity log', 'Who added, changed or deleted what, and every sign-in. Agency-wide.', 62)
ON CONFLICT ("code") DO NOTHING;

-- Grant each to the roles whose existing permissions already mean it, keyed on
-- permissions, never role names:
--   - seeing every domestic round (domestic_sale.read.all) → every field
--     staff's report, and, with commercial_sale.create, recording commercial
--     invoices for them — the office already does both for domestic;
--   - seeing only one's own rounds → one's own report;
--   - the activity log → system roles only.
CREATE TEMP TABLE "_release_grants" AS
SELECT r."id" AS role_id, p."id" AS permission_id, p."code"
FROM "roles" r
JOIN "permissions" p ON p."code" IN (
  'commercial_sale.record_for_others', 'report.field_staff.own',
  'report.field_staff.all', 'activity_log.read'
)
WHERE (
    (p."code" = 'report.field_staff.all' AND EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'domestic_sale.read.all'))
    OR (p."code" = 'commercial_sale.record_for_others' AND EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'domestic_sale.read.all')
      AND EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'commercial_sale.create'))
    OR (p."code" = 'report.field_staff.own' AND EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'domestic_sale.read.own')
      AND NOT EXISTS (
      SELECT 1 FROM "role_permissions" rp JOIN "permissions" g ON g."id" = rp."permission_id"
      WHERE rp."role_id" = r."id" AND g."code" = 'domestic_sale.read.all'))
    OR (p."code" = 'activity_log.read' AND r."is_system")
  )
  AND NOT EXISTS (
    SELECT 1 FROM "role_permissions" rp
    WHERE rp."role_id" = r."id" AND rp."permission_id" = p."id"
  );

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT role_id, permission_id FROM "_release_grants";

-- Every RBAC change is audited, this one included.
INSERT INTO "rbac_audit_logs" ("action", "actor_name", "role_id", "role_name", "added", "removed")
SELECT 'ROLE_UPDATED', 'Migration: field staff report and activity log permissions', r."id", r."name",
       array_agg(g."code" ORDER BY g."code"), ARRAY[]::TEXT[]
FROM "_release_grants" g JOIN "roles" r ON r."id" = g.role_id
GROUP BY r."id", r."name";

DROP TABLE "_release_grants";

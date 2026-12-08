-- The owner's activity log: who added, changed or deleted what, and every
-- sign-in. Append-only.
CREATE TYPE "activity_action" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'SIGN_IN', 'SIGN_IN_FAILED');

CREATE TABLE "activity_logs" (
    "id" SERIAL NOT NULL,
    "action" "activity_action" NOT NULL,
    "module" VARCHAR(40) NOT NULL,
    "entity_id" INTEGER,
    "reference" VARCHAR(200),
    "summary" TEXT,
    "actor_id" INTEGER,
    "actor_name" VARCHAR(200),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "activity_logs_created_at_idx" ON "activity_logs"("created_at");
CREATE INDEX "activity_logs_actor_id_created_at_idx" ON "activity_logs"("actor_id", "created_at");
CREATE INDEX "activity_logs_module_created_at_idx" ON "activity_logs"("module", "created_at");

ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

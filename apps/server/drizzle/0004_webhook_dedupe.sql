ALTER TABLE "runs" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "runs_workflow_dedupe_uq" ON "runs" USING btree ("workflow_id","dedupe_key");
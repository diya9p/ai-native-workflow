ALTER TYPE "public"."run_status" ADD VALUE 'waiting';--> statement-breakpoint
ALTER TYPE "public"."step_status" ADD VALUE 'waiting';--> statement-breakpoint
ALTER TABLE "run_steps" ADD COLUMN "usage" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "llm_tokens" integer;
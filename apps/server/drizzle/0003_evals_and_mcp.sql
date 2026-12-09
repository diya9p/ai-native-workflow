CREATE TABLE "eval_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workflow_id" uuid NOT NULL,
	"node_id" text NOT NULL,
	"name" text NOT NULL,
	"input" jsonb,
	"trigger" jsonb,
	"nodes" jsonb,
	"checks" jsonb NOT NULL,
	"source_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workflow_id" uuid NOT NULL,
	"node_id" text NOT NULL,
	"workflow_version" integer NOT NULL,
	"node" jsonb NOT NULL,
	"passed" integer NOT NULL,
	"total" integer NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"judge_cost_usd" double precision DEFAULT 0 NOT NULL,
	"duration_ms" integer NOT NULL,
	"results" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "mcp" jsonb;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eval_cases_workflow_node_idx" ON "eval_cases" USING btree ("workflow_id","node_id");--> statement-breakpoint
CREATE INDEX "eval_runs_workflow_node_idx" ON "eval_runs" USING btree ("workflow_id","node_id","created_at");
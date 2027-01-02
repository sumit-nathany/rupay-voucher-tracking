CREATE TABLE "app"."rupay_sync_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"portal_account_id" uuid NOT NULL,
	"booking_id" text NOT NULL,
	"transaction_id" text,
	"service_name" text DEFAULT '' NOT NULL,
	"provider_name" text DEFAULT '' NOT NULL,
	"product_name" text DEFAULT '' NOT NULL,
	"order_date" date,
	"raw_status" text NOT NULL,
	"code_encrypted" text,
	"proposal_status" text DEFAULT 'pending' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "rupay_sync_proposals_workspace_account_booking_key" UNIQUE("workspace_id","portal_account_id","booking_id"),
	CONSTRAINT "rupay_sync_proposals_status_check" CHECK ("app"."rupay_sync_proposals"."proposal_status" IN ('pending', 'merged', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "app"."rupay_sync_proposals" ADD CONSTRAINT "rupay_sync_proposals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."rupay_sync_proposals" ADD CONSTRAINT "rupay_sync_proposals_account_fkey" FOREIGN KEY ("workspace_id","portal_account_id") REFERENCES "app"."portal_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_rupay_sync_proposals_workspace_status" ON "app"."rupay_sync_proposals" USING btree ("workspace_id","proposal_status","fetched_at" DESC NULLS LAST);
--> statement-breakpoint
-- Grant permissions on rupay_sync_proposals to application roles (postgres, service_role, rupay_worker).
-- Keeps Supabase anon / authenticated roles locked down per 0001_lockdown.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'postgres') THEN
    GRANT ALL ON TABLE "app"."rupay_sync_proposals" TO postgres;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE "app"."rupay_sync_proposals" TO service_role;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rupay_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."rupay_sync_proposals" TO rupay_worker;
  END IF;
END $$;

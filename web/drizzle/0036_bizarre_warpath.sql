CREATE TABLE "app"."catalog_card_type_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"holder_id" uuid,
	"bank_name" text NOT NULL,
	"card_name" text NOT NULL,
	"last_four" text,
	"note" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_catalog_type_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	CONSTRAINT "catalog_card_type_requests_status_check" CHECK ("app"."catalog_card_type_requests"."status" IN ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "app"."notification_unsubscribe_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_unsubscribe_tokens_hash_key" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."workspace_notification_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"email_enabled" boolean DEFAULT true NOT NULL,
	"telegram_enabled" boolean DEFAULT true NOT NULL,
	"whatsapp_enabled" boolean DEFAULT false NOT NULL,
	"days_before" integer[] DEFAULT '{7,3,1}' NOT NULL,
	"digest_hour_ist" integer DEFAULT 9 NOT NULL,
	"stale_order_days" integer DEFAULT 7 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_notification_settings_digest_hour_check" CHECK ("app"."workspace_notification_settings"."digest_hour_ist" >= 0 AND "app"."workspace_notification_settings"."digest_hour_ist" <= 23)
);
--> statement-breakpoint
ALTER TABLE "app"."notification_preferences" ADD COLUMN "telegram_enabled" boolean;--> statement-breakpoint
ALTER TABLE "app"."notification_preferences" ADD COLUMN "whatsapp_enabled" boolean;--> statement-breakpoint
ALTER TABLE "app"."notification_preferences" ADD COLUMN "digest_hour_ist" integer;--> statement-breakpoint
ALTER TABLE "app"."catalog_card_type_requests" ADD CONSTRAINT "catalog_card_type_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."catalog_card_type_requests" ADD CONSTRAINT "catalog_card_type_requests_created_catalog_type_id_bank_card_types_id_fk" FOREIGN KEY ("created_catalog_type_id") REFERENCES "app"."bank_card_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."catalog_card_type_requests" ADD CONSTRAINT "catalog_card_type_requests_holder_fkey" FOREIGN KEY ("workspace_id","holder_id") REFERENCES "app"."card_holders"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notification_unsubscribe_tokens" ADD CONSTRAINT "notification_unsubscribe_tokens_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."workspace_notification_settings" ADD CONSTRAINT "workspace_notification_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_catalog_card_type_requests_workspace_status" ON "app"."catalog_card_type_requests" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "idx_notification_unsubscribe_workspace" ON "app"."notification_unsubscribe_tokens" USING btree ("workspace_id");
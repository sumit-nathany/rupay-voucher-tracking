ALTER TABLE "app"."benefit_instances" ADD CONSTRAINT "benefit_instances_workspace_id_id_key" UNIQUE("workspace_id","id");--> statement-breakpoint
CREATE TABLE "app"."inbound_mailboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"portal_account_id" uuid NOT NULL,
	"alias_token" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "inbound_mailboxes_alias_token_key" UNIQUE("alias_token"),
	CONSTRAINT "inbound_mailboxes_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "inbound_mailboxes_status_check" CHECK ("app"."inbound_mailboxes"."status" IN ('active', 'revoked', 'rotated'))
);
--> statement-breakpoint
CREATE TABLE "app"."inbound_message_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"confidence" text NOT NULL,
	"match_reason" text NOT NULL,
	"decision" text NOT NULL,
	"fields_changed" text[],
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_message_matches_message_instance_key" UNIQUE("message_id","instance_id"),
	CONSTRAINT "inbound_message_matches_confidence_check" CHECK ("app"."inbound_message_matches"."confidence" IN ('high', 'medium', 'low')),
	CONSTRAINT "inbound_message_matches_decision_check" CHECK ("app"."inbound_message_matches"."decision" IN ('candidate', 'auto_applied', 'accepted', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "app"."inbound_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"portal_account_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL,
	"source_message_key" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sender_domain" text,
	"subject_redacted" text,
	"parse_state" text DEFAULT 'pending' NOT NULL,
	"parser_id" text,
	"parser_version" text,
	"extracted_type" text,
	"extracted_encrypted" text,
	"review_state" text DEFAULT 'none' NOT NULL,
	"review_reason" text,
	"matched_instance_id" uuid,
	"retention_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_messages_provider_event_key" UNIQUE("provider_event_id"),
	CONSTRAINT "inbound_messages_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "inbound_messages_workspace_source_key" UNIQUE("workspace_id","source_message_key"),
	CONSTRAINT "inbound_messages_parse_state_check" CHECK ("app"."inbound_messages"."parse_state" IN ('pending', 'parsed', 'unrecognized', 'failed')),
	CONSTRAINT "inbound_messages_extracted_type_check" CHECK ("app"."inbound_messages"."extracted_type" IS NULL OR "app"."inbound_messages"."extracted_type" IN ('order_confirmation', 'voucher_delivery')),
	CONSTRAINT "inbound_messages_review_state_check" CHECK ("app"."inbound_messages"."review_state" IN ('none', 'auto_applied', 'needs_review', 'accepted', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "app"."inbound_mailboxes" ADD CONSTRAINT "inbound_mailboxes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_mailboxes" ADD CONSTRAINT "inbound_mailboxes_account_fkey" FOREIGN KEY ("workspace_id","portal_account_id") REFERENCES "app"."portal_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_message_matches" ADD CONSTRAINT "inbound_message_matches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_message_matches" ADD CONSTRAINT "inbound_message_matches_message_fkey" FOREIGN KEY ("workspace_id","message_id") REFERENCES "app"."inbound_messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_message_matches" ADD CONSTRAINT "inbound_message_matches_instance_fkey" FOREIGN KEY ("workspace_id","instance_id") REFERENCES "app"."benefit_instances"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_messages" ADD CONSTRAINT "inbound_messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_messages" ADD CONSTRAINT "inbound_messages_mailbox_fkey" FOREIGN KEY ("workspace_id","mailbox_id") REFERENCES "app"."inbound_mailboxes"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_messages" ADD CONSTRAINT "inbound_messages_account_fkey" FOREIGN KEY ("workspace_id","portal_account_id") REFERENCES "app"."portal_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."inbound_messages" ADD CONSTRAINT "inbound_messages_matched_instance_fkey" FOREIGN KEY ("workspace_id","matched_instance_id") REFERENCES "app"."benefit_instances"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_mailboxes_active_account_unique" ON "app"."inbound_mailboxes" USING btree ("workspace_id","portal_account_id") WHERE "app"."inbound_mailboxes"."status" = 'active';--> statement-breakpoint
CREATE INDEX "idx_inbound_mailboxes_workspace_account" ON "app"."inbound_mailboxes" USING btree ("workspace_id","portal_account_id");--> statement-breakpoint
CREATE INDEX "idx_inbound_message_matches_workspace_message" ON "app"."inbound_message_matches" USING btree ("workspace_id","message_id");--> statement-breakpoint
CREATE INDEX "idx_inbound_messages_workspace_review" ON "app"."inbound_messages" USING btree ("workspace_id","review_state","received_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_inbound_messages_retention" ON "app"."inbound_messages" USING btree ("retention_expires_at") WHERE "app"."inbound_messages"."extracted_encrypted" IS NOT NULL;
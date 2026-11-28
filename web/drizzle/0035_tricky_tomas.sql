CREATE INDEX "idx_benefit_instances_workspace_archived_period" ON "app"."benefit_instances" USING btree ("workspace_id","archived","period_start","period_end");--> statement-breakpoint
CREATE INDEX "idx_benefit_instances_workspace_archived_status_end" ON "app"."benefit_instances" USING btree ("workspace_id","archived","order_status","period_end");--> statement-breakpoint
CREATE INDEX "idx_benefit_instances_expiring" ON "app"."benefit_instances" USING btree ("workspace_id","expiry_date") WHERE "app"."benefit_instances"."archived" = false AND "app"."benefit_instances"."order_status" = 'Coupon Received' AND "app"."benefit_instances"."sold_for" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_benefit_instances_workspace_card" ON "app"."benefit_instances" USING btree ("workspace_id","card_id");--> statement-breakpoint
CREATE INDEX "idx_benefit_instances_workspace_override" ON "app"."benefit_instances" USING btree ("workspace_id","override_id");--> statement-breakpoint
CREATE INDEX "idx_benefit_instances_benefit" ON "app"."benefit_instances" USING btree ("benefit_id");--> statement-breakpoint
CREATE INDEX "idx_benefits_bank_card_type" ON "app"."benefits" USING btree ("bank_card_type_id");--> statement-breakpoint
CREATE INDEX "idx_cards_workspace_holder" ON "app"."cards" USING btree ("workspace_id","holder_id");--> statement-breakpoint
CREATE INDEX "idx_cards_bank_card_type" ON "app"."cards" USING btree ("bank_card_type_id");--> statement-breakpoint
CREATE INDEX "idx_portal_order_attempts_state_lease" ON "app"."portal_order_attempts" USING btree ("state","lease_expires_at");
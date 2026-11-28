-- Grant permissions on Wave 2/3 tables to application roles (postgres, service_role, rupay_worker).
-- Keeps Supabase anon / authenticated roles locked down per 0001_lockdown.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'postgres') THEN
    GRANT ALL ON TABLE "app"."catalog_card_type_requests" TO postgres;
    GRANT ALL ON TABLE "app"."workspace_notification_settings" TO postgres;
    GRANT ALL ON TABLE "app"."notification_unsubscribe_tokens" TO postgres;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE "app"."catalog_card_type_requests" TO service_role;
    GRANT ALL ON TABLE "app"."workspace_notification_settings" TO service_role;
    GRANT ALL ON TABLE "app"."notification_unsubscribe_tokens" TO service_role;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rupay_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."catalog_card_type_requests" TO rupay_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."workspace_notification_settings" TO rupay_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."notification_unsubscribe_tokens" TO rupay_worker;
  END IF;
END $$;

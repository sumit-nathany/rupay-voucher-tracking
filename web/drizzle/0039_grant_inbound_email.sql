-- Grant permissions on inbound email tables to application roles (postgres, service_role, rupay_worker).
-- Keeps Supabase anon / authenticated roles locked down per 0001_lockdown.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'postgres') THEN
    GRANT ALL ON TABLE "app"."inbound_mailboxes" TO postgres;
    GRANT ALL ON TABLE "app"."inbound_messages" TO postgres;
    GRANT ALL ON TABLE "app"."inbound_message_matches" TO postgres;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE "app"."inbound_mailboxes" TO service_role;
    GRANT ALL ON TABLE "app"."inbound_messages" TO service_role;
    GRANT ALL ON TABLE "app"."inbound_message_matches" TO service_role;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rupay_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."inbound_mailboxes" TO rupay_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."inbound_messages" TO rupay_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."inbound_message_matches" TO rupay_worker;
  END IF;
END $$;
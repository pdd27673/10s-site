DROP INDEX "idx_courts_venue";--> statement-breakpoint
DROP INDEX "idx_log_channel_slot";--> statement-breakpoint
DROP INDEX "idx_slots_venue_date_time";--> statement-breakpoint
-- Round-robin cursors of the retired watch-targeted reconcile clock. Nothing reads them.
DELETE FROM "feed_state" WHERE "source" = 'reconcile';

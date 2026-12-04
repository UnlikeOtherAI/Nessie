ALTER TABLE "agent_triggers" ADD COLUMN "guest_booking_allocation_id" UUID,
    ADD COLUMN "guest_booking_kind" TEXT;
CREATE UNIQUE INDEX "agent_triggers_guest_booking_source_key"
    ON "agent_triggers"("guest_booking_allocation_id", "guest_booking_kind");
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_guest_booking_allocation_id_fkey"
    FOREIGN KEY ("guest_booking_allocation_id") REFERENCES "sms_allocations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_guest_booking_source_check"
    CHECK (("guest_booking_allocation_id" IS NULL AND "guest_booking_kind" IS NULL)
        OR ("guest_booking_allocation_id" IS NOT NULL AND "guest_booking_kind" IS NOT NULL
            AND "guest_booking_kind" IN ('sms', 'voice')));

-- One prepaid admission can place at most one parent telephone call.
CREATE UNIQUE INDEX "phone_calls_billing_reservation_id_key"
  ON "phone_calls"("billing_reservation_id");

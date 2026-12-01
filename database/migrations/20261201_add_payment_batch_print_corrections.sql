ALTER TABLE payment_batches
  ADD COLUMN correction_requests JSON NULL AFTER allocations;

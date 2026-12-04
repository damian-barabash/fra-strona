-- Lapland prices are entered gross (VAT included); the net stored in bookings.total gets cents (3150 / 1.23 = 2560.98)
alter table public.bookings alter column total type numeric(12,2) using total::numeric(12,2);

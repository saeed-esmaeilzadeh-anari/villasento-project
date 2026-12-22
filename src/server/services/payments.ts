import type { SafeUser } from "../session";
import { startBookingPayment } from "./financial";

export function startPayment(user: SafeUser, bookingId: string, idempotencyKey: string) {
  return startBookingPayment(user, bookingId, idempotencyKey);
}

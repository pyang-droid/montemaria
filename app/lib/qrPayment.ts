export type PaymentMethod = "gcash" | "maya";

export const paymentReferencePattern = /^[A-Z0-9]{6,40}$/;

const paymentQrCodes: Record<PaymentMethod, string> = {
  gcash: "/gcash.jpg",
  maya: "/maya.jpg",
};

export function getPaymentQrCodes(): Record<PaymentMethod, string> {
  return paymentQrCodes;
}

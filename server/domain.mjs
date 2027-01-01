import { z } from "zod";
export const id = z.string().regex(/^[a-f0-9]{24}$/);
export const name = z.string().trim().min(2).max(100);
export const address = z.string().trim().min(3).max(300);
export const grams = z.number().int().positive().max(1000000);
export const distinct = (items) =>
  new Set(items.map((x) => x.category)).size === items.length;
export const lines = (field) =>
  z
    .array(
      z.strictObject({
        category: id,
        [field]: grams,
        ...(field === "estimatedGrams"
          ? {
              description: z.string().trim().max(500).optional(),
              uploadId: id.optional(),
            }
          : {}),
      }),
    )
    .min(1)
    .max(30)
    .refine(distinct, "Duplicate category");
export const processed = (line) => line.actualGrams > 0 &&
  (line.recycledGrams ?? 0) + (line.discardedGrams ?? 0) === line.actualGrams;
export const transitions = {
  REQUESTED: { APPROVED: "admin", REJECTED: "admin", CANCELLED: "customer" },
  APPROVED: { SCHEDULED: "operator", CANCELLED: "customer" },
  SCHEDULED: { COLLECTED: "operator", CANCELLED: "customer" },
  COLLECTED: { AWAITING_PAYMENT: "operator" },
  AWAITING_PAYMENT: { PAID: "admin" },
  PAID: { COMPLETED: "operator" },
  COMPLETED: {},
  REJECTED: {},
  CANCELLED: {},
};
export function check(ok, status = 400, message = "Invalid request") {
  if (!ok) throw Object.assign(new Error(message), { http: status });
}
export function fee(items, field) {
  return Math.round(
    items.reduce((sum, x) => sum + x.pricePerKg * x[field], 0) / 1000,
  );
}
export function reconcile(items, actual) {
  check(items.length === actual.length, 400, "Provide all collected weights");
  for (const item of items) {
    const match = actual.find((x) => x.category === String(item.category));
    check(match, 400, "Unknown category");
    item.actualGrams = match.actualGrams;
  }
}

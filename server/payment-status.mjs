import { Payment, Request } from "./models.mjs";

// Payment rows are written only by verified settlement. Never infer PAID
// from the collection stage or from the existence of a checkout session.
function paymentMatch(r) {
  return {
    request: r._id,
    customer: r.customer,
    amount: r.finalFee ?? 0,
    confirmedBy: null,
    reference: /^pi_.+/,
  };
}

export async function verifiedPayment(r, session = null) {
  return r.finalFee > 0 && await Payment.exists(paymentMatch(r)).session(session);
}
export async function resolvePaymentStatus(r, session = null) {
  if (r.paymentStatus) return;
  const paid = await verifiedPayment(r, session);
  r.paymentStatus = paid ? "PAID" : r.checkoutId && r.status === "AWAITING_PAYMENT"
    ? "PENDING" : "UNPAID";
}

// Include legacy rows before pagination so totals and pages remain correct.
export async function legacyIds(where, status) {
  const ids = [];
  const rows = Request.find({ ...where, paymentStatus: null }).lean().cursor();
  for await (const row of rows) {
    await resolvePaymentStatus(row);
    if (row.paymentStatus === status) ids.push(row._id);
  }
  return ids;
}

export async function backfill(apply = false) {
  const counts = { scanned: 0, updated: 0, review: 0 };
  for await (const row of Request.find({ paymentStatus: null }).lean().cursor()) {
    counts.scanned++;
    await resolvePaymentStatus(row);
    if (["PAID", "COMPLETED"].includes(row.status) !== (row.paymentStatus === "PAID")) {
      counts.review++;
      continue;
    }
    counts[row.paymentStatus] = (counts[row.paymentStatus] ?? 0) + 1;
    if (apply) {
      const result = await Request.updateOne(
        { _id: row._id, status: row.status, paymentStatus: null, checkoutId: row.checkoutId ?? null },
        { $set: { paymentStatus: row.paymentStatus } },
        { timestamps: false },
      );
      counts.updated += result.modifiedCount;
    }
  }
  return counts;
}

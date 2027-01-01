import Stripe from "stripe";
import mongoose from "mongoose";
import { Router } from "express";
import { env, allow } from "./auth.mjs";
import { Request, Payment, Notification } from "./models.mjs";
import { check, id } from "./domain.mjs";
import { record } from "./workflow.mjs";
const key = process.env.STRIPE_SECRET_KEY;
const secret = process.env.STRIPE_WEBHOOK_SECRET;
export const stripe =
  key?.startsWith("sk_test_") && secret?.startsWith("whsec_")
    ? new Stripe(key)
    : null;
function configured() {
  check(stripe, 503, "Stripe test checkout is not configured");
  return stripe;
}
export const checkout = Router();
async function owned(req) {
  const r = await Request.findOne({
    _id: id.parse(req.params.id),
    customer: req.actor._id,
  });
  check(r, 404, "Request not found");
  return r;
}
async function verify(sessionId) {
  const s = await configured().checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent.latest_charge"],
  });
  if (s.status === "expired" && !s.livemode && s.payment_status !== "paid")
    await markFailed(s.metadata, s.id);
  return settle(s);
}
async function markFailed(metadata, checkoutId) {
  return Request.findOneAndUpdate(
    {
      _id: id.parse(metadata.request),
      customer: metadata.customer,
      status: "AWAITING_PAYMENT",
      checkoutId,
      paymentStatus: { $ne: "PAID" },
    },
    { $set: { paymentStatus: "FAILED" }, $inc: { __v: 1 } },
  );
}
// Only call with a Checkout Session retrieved by the Stripe SDK.
export async function settle(s) {
  check(
    !s.livemode && s.mode === "payment" && s.metadata?.request,
    400,
    "Invalid checkout",
  );
  if (s.payment_status !== "paid") return false;
  const intent = s.payment_intent;
  check(
    s.status === "complete" &&
      intent?.status === "succeeded" &&
      !intent.livemode &&
      intent.amount_received === s.amount_total &&
      intent.currency === "bdt" &&
      s.currency === "bdt",
    409,
    "Unverified transaction",
  );
  return mongoose.connection.transaction(async (session) => {
    const r = await Request.findById(id.parse(s.metadata.request)).session(
      session,
    );
    check(
      r &&
        r.checkoutId === s.id &&
        String(r.customer) === s.metadata.customer &&
        r.finalFee === s.amount_total,
      409,
      "Checkout mismatch",
    );
    if (
      await Payment.exists({ request: r._id, reference: intent.id }).session(
        session,
      )
    )
      return true;
    check(r.status === "AWAITING_PAYMENT", 409, "Not payable");
    await new Payment({
      request: r._id,
      customer: r.customer,
      operator: r.operator,
      amount: r.finalFee,
      method: "Stripe card",
      paidAt: intent.latest_charge?.created
        ? new Date(intent.latest_charge.created * 1000)
        : new Date(),
      reference: intent.id,
    }).save({ session });
    r.status = "PAID";
    r.paymentStatus = "PAID";
    await record(r, { _id: r.customer }, session);
    return true;
  });
}
checkout.post("/requests/:id/checkout", allow("customer"), async (req, res) => {
  const r = await owned(req);
  check(
    r.status === "AWAITING_PAYMENT" && r.finalFee > 0 &&
      r.paymentStatus !== "PAID" && !(await Payment.exists({ request: r._id })),
    409,
    "A positive unpaid balance is required",
  );
  const sessions = configured().checkout.sessions;
  const old = r.checkoutId && await sessions.retrieve(r.checkoutId, {
    expand: ["payment_intent.latest_charge"],
  });
  if (old?.status === "complete") {
    // A completed session can still be processing. Only replace it after
    // Stripe confirms a failed intent that cannot finish this checkout.
    const retry = r.paymentStatus === "FAILED" &&
      old.payment_status === "unpaid" &&
      ["canceled", "requires_payment_method"].includes(old.payment_intent?.status);
    if (!retry) return res.json({ paid: await settle(old) });
  }
  const root = env.CLIENT_ORIGIN + "/dashboard/requests/" + r.id;
  const metadata = { request: r.id, customer: String(r.customer) };
  const s = old?.status === "open" ? old : await sessions.create(
    {
      mode: "payment",
      payment_method_types: ["card"],
      metadata,
      payment_intent_data: { metadata },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "bdt",
            unit_amount: r.finalFee,
            product_data: { name: "EcoCollect pickup " + r.id },
          },
        },
      ],
      success_url: root + "?checkout=success",
      cancel_url: root + "?checkout=cancelled",
    },
    { idempotencyKey: "eco-" + r.id + "-" + (r.checkoutId ?? "initial") },
  );
  check(!s.livemode && s.status === "open" && s.url && s.id &&
    s.metadata?.request === r.id && s.metadata.customer === String(r.customer) &&
    s.amount_total === r.finalFee && s.currency === "bdt", 502, "Invalid checkout");
  const saved = await Request.updateOne(
    {
      _id: r._id,
      status: "AWAITING_PAYMENT",
      checkoutId: r.checkoutId ?? null,
      paymentStatus: { $ne: "PAID" },
    },
    { $set: { checkoutId: s.id, paymentStatus: "PENDING" }, $inc: { __v: 1 } },
  );
  check(
    saved.matchedCount ||
      (await Request.exists({ _id: r._id, checkoutId: s.id, paymentStatus: "PENDING" })),
    409,
    "Checkout changed",
  );
  res.json({ url: s.url });
});
checkout.post("/requests/:id/verify", allow("customer"), async (req, res) => {
  const r = await owned(req);
  check(r.checkoutId, 409, "No checkout found");
  res.json({ paid: await verify(r.checkoutId) });
});
export async function webhook(req, res) {
  configured();
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.get("stripe-signature"),
      secret,
    );
  } catch {
    return res.status(400).json({ error: "Invalid Stripe signature" });
  }
  check(!event.livemode, 400, "Test events only");
  const obj = event.data.object;
  if (obj.metadata?.request) {
    if (
      [
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
      ].includes(event.type)
    )
      await verify(obj.id);
    if (
      [
        "checkout.session.expired",
        "checkout.session.async_payment_failed",
        "payment_intent.payment_failed",
      ].includes(event.type)
    ) {
      let checkoutId = obj.id;
      if (event.type === "payment_intent.payment_failed") {
        const current = await Request.findOne({
          _id: id.parse(obj.metadata.request),
          status: "AWAITING_PAYMENT",
          customer: obj.metadata.customer,
        });
        if (!current?.checkoutId) return res.json({ received: true });
        const active = await stripe.checkout.sessions.retrieve(current.checkoutId);
        if (active.payment_intent !== obj.id || active.payment_status === "paid")
          return res.json({ received: true });
        checkoutId = current.checkoutId;
      }
      const r = await markFailed(obj.metadata, checkoutId);
      if (r)
        await Notification.updateOne(
          { event: event.id },
          {
            $setOnInsert: {
              recipient: r.customer,
              request: r._id,
              message: "Checkout expired or payment failed. Please retry.",
            },
          },
          { upsert: true },
        );
    }
  }
  res.json({ received: true });
}

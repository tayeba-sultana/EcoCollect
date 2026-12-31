import Stripe from "stripe";
import mongoose from "mongoose";
import { Router } from "express";
import { env, allow } from "./auth.mjs";
import { Request, Payment, Notification } from "./models.mjs";
import { check, id } from "./domain.mjs";
import { record } from "./workflow.mjs";
const key = process.env.STRIPE_SECRET_KEY;
const secret = process.env.STRIPE_WEBHOOK_SECRET;
const stripe =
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
    expand: ["payment_intent"],
  });
  return settle(s);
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
      reference: intent.id,
    }).save({ session });
    r.status = "PAID";
    await record(r, { _id: r.customer }, session);
    return true;
  });
}
checkout.post("/requests/:id/checkout", allow("customer"), async (req, res) => {
  const r = await owned(req);
  check(
    r.status === "AWAITING_PAYMENT" && r.finalFee > 0,
    409,
    "A positive unpaid balance is required",
  );
  const sessions = configured().checkout.sessions;
  if (r.checkoutId) {
    const old = await sessions.retrieve(r.checkoutId);
    if (old.status === "open") return res.json({ url: old.url });
    if (old.status === "complete")
      return res.json({ paid: await verify(old.id) });
  }
  const root = env.CLIENT_ORIGIN + "/dashboard/requests/" + r.id;
  const metadata = { request: r.id, customer: String(r.customer) };
  const s = await sessions.create(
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
  check(!s.livemode && s.url, 502, "Invalid checkout");
  const saved = await Request.updateOne(
    {
      _id: r._id,
      status: "AWAITING_PAYMENT",
      checkoutId: r.checkoutId ?? null,
    },
    { $set: { checkoutId: s.id } },
  );
  check(
    saved.matchedCount ||
      (await Request.exists({ _id: r._id, checkoutId: s.id })),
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
      const r = await Request.findOne({
        _id: id.parse(obj.metadata.request),
        status: "AWAITING_PAYMENT",
        customer: obj.metadata.customer,
      });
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

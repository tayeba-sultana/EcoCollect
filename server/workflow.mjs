import mongoose from "mongoose";
import { z } from "zod";
import { Router } from "express";
import { requestView } from "./services.mjs";
import { resolvePaymentStatus, verifiedPayment } from "./payment-status.mjs";
import { allow, scope, users } from "./auth.mjs";
import {
  Request,
  WasteUpload,
  Category,
  Area,
  Center,
  Recycling,
  Operator,
  Notification,
} from "./models.mjs";
import {
  check,
  id,
  address,
  processed,
  lines,
  transitions,
  fee,
  reconcile,
} from "./domain.mjs";
export const workflow = Router();
const transaction = (fn) => async (req, res) => {
  const result = await mongoose.connection.transaction((session) =>
    fn(req, session),
  );
  res.status(req.method === "POST" ? 201 : 200).json(result instanceof Request ? requestView(result) : result);
};
export async function record(request, actor, session) {
  request.history.push({
    status: request.status,
    actor: actor._id,
    operator: request.operator,
    at: request.status === "COLLECTED" && request.isModified("status")
      ? request.collectedAt : new Date(),
  });
  await request.save({ session });
  const recipients = [request.customer, request.operator].filter(Boolean);
  const admins = await users
    .find({ role: "admin", active: true }, { session, projection: { _id: 1 } })
    .toArray();
  recipients.push(...admins.map((x) => x._id));
  await Notification.insertMany(
    recipients.map((recipient) => ({
      recipient,
      request: request._id,
      message: "Collection " + request.status,
    })),
    { session },
  );
  return request;
}
workflow.post(
  "/requests",
  allow("customer"),
  transaction(async ({ actor, body }, session) => {
    const input = z
      .strictObject({
        area: id, address, items: lines("estimatedGrams"),
        preferredDate: z.iso.date().refine(day => day >=
          new Date(Date.now() + 21600000).toISOString().slice(0, 10), "Choose today or later"),
        timeSlot: z.enum(["Morning", "Afternoon", "Evening"]),
        instructions: z.string().trim().max(500).optional(),
        reviewedPrices: z.array(z.number().int().positive()).max(30).optional(),
      })
      .parse(body);
    const { reviewedPrices, ...pickup } = input;
    // Serialize new references with concurrent catalog deletion.
    const area = await Area.findOneAndUpdate({ _id: input.area, active: true },
      { $inc: { __v: 1 } }, { session, timestamps: false });
    check(area, 400, "Invalid service area");
    const selection = {
      _id: { $in: input.items.map((x) => x.category) },
      active: true,
    };
    await Category.updateMany(selection, { $inc: { __v: 1 } }, { session, timestamps: false });
    const categories = await Category.find(selection).session(session);
    const items = [];
    for (const { uploadId, ...x } of input.items) {
      const cat = categories.find((c) => c.id === x.category);
      check(cat, 400, "Invalid waste category");
      check(!reviewedPrices || reviewedPrices[items.length] === cat.pricePerKg,
        409, "Prices changed. Refresh and review your pickup again.");
      const item = { ...x, name: cat.name, pricePerKg: cat.pricePerKg };
      if (uploadId) {
        const upload = await WasteUpload.findOneAndDelete({
          _id: uploadId, customer: actor._id, category: cat._id,
          expiresAt: { $gt: new Date() },
        }).session(session);
        check(upload, 400, "Invalid or expired waste photo. Please upload again.");
        item.image = upload.image;
      }
      items.push(item);
    }
    return record(
      new Request({
        ...pickup,
        areaName: area.name,
        customer: actor._id,
        items,
        estimatedFee: fee(items, "estimatedGrams"),
      }),
      actor,
      session,
    );
  }),
);
async function owned(req, session) {
  const request = await Request.findOne({
    _id: id.parse(req.params.id),
    ...scope(req.actor),
  }).session(session);
  check(request, 404, "Request not found");
  await resolvePaymentStatus(request, session);
  if (request.status === "PAID")
    check(request.paymentStatus === "PAID" && await verifiedPayment(request, session),
      409, "Verified payment required");
  return request;
}
const extra = {
  APPROVED: { operator: id },
  COLLECTED: {
    collectedAt: z.iso.datetime({ offset: true }).transform(x => new Date(x)).optional(),
    collectionNotes: z.string().trim().max(500).optional(),
  },
  SCHEDULED: {
    scheduledAt: z.iso
      .datetime({ offset: true })
      .transform((x) => new Date(x))
      .refine((x) => x > new Date(), "Choose a future time"),
  },
  AWAITING_PAYMENT: { items: lines("actualGrams") },
  REJECTED: { reason: address },
  CANCELLED: { reason: address },
};
workflow.patch(
  "/requests/:id/status",
  transaction(async (req, session) => {
    const { actor, body } = req;
    const request = await owned(req, session);
    const status = z.enum(Object.keys(transitions)).parse(body?.status);
    check(status !== "PAID", 403, "Stripe verification required");
    const role = transitions[request.status][status];
    check(role, 409, "Invalid status transition");
    check(
      actor.role === role || (status === "CANCELLED" && actor.role === "admin"),
      403,
      "Access denied",
    );
    const data = z
      .strictObject({ status: z.literal(status), ...extra[status] })
      .parse(body);
    if (status === "APPROVED") {
      await assign(request, data.operator, session);
    }
    if (data.reason) request.reason = data.reason;
    if (status === "COLLECTED") {
      const at = data.collectedAt ?? new Date();
      check(at >= request.history.at(-1).at && at <= new Date(), 400, "Check collection date");
      request.collectedAt = at;
      request.collectionNotes = data.collectionNotes;
    }
    if (data.scheduledAt) request.scheduledAt = data.scheduledAt;
    if (status === "AWAITING_PAYMENT") {
      reconcile(request.items, data.items);
      request.finalFee = fee(request.items, "actualGrams");
    }
    if (status === "COMPLETED")
      check(
        request.items.length && request.items.every(processed),
        409,
        "Account for all collected weights first",
      );
    request.status = status;
    return record(request, actor, session);
  }),
);
async function assign(request, user, session) {
  check(
    await Operator.findOneAndUpdate({ user, active: true, areas: request.area },
      { $inc: { __v: 1 } }, { session, timestamps: false }) &&
      await users.findOne({ _id: new mongoose.Types.ObjectId(user), active: true, role: "operator" }, { session }),
    400,
    "Operator unavailable in area",
  );
  request.operator = user;
}
workflow.patch(
  "/requests/:id/assignment",
  allow("admin"),
  transaction(async (req, session) => {
    const request = await owned(req, session);
    check(
      [
        "APPROVED",
        "SCHEDULED",
        "COLLECTED",
        "AWAITING_PAYMENT",
        "PAID",
      ].includes(request.status),
      409,
      "Cannot reassign",
    );
    const { operator } = z.strictObject({ operator: id }).parse(req.body);
    await assign(request, operator, session);
    return record(request, req.actor, session);
  }),
);
workflow.post(
  "/requests/:id/recycling",
  allow("operator"),
  transaction(async (req, session) => {
    const request = await owned(req, session);
    check(request.status === "PAID", 409, "Payment required");
    const input = z
      .strictObject({
        category: id,
        center: id,
        grams: z.number().int().nonnegative(),
        discardedGrams: z.number().int().nonnegative().default(0),
      })
      .parse(req.body);
    const line = request.items.find(
      (x) => String(x.category) === input.category,
    );
    check(
      line &&
        input.grams + input.discardedGrams > 0 &&
        line.recycledGrams +
          (line.discardedGrams ?? 0) +
          input.grams +
          input.discardedGrams <=
          line.actualGrams,
      400,
      "Invalid category or quantity",
    );
    check(
      await Center.exists({ _id: input.center, active: true }).session(session),
      400,
      "Invalid center",
    );
    line.recycledGrams += input.grams;
    line.discardedGrams = (line.discardedGrams ?? 0) + input.discardedGrams;
    await request.save({ session });
    const entry = await new Recycling({
      categoryName: line.name,
      ...input,
      customer: request.customer,
      operator: request.operator,
      request: request._id,
    }).save({ session });
    return { ...entry.toObject(), processingStatus: processed(line) ? "PROCESSED" : "PENDING" };
  }),
);

import mongoose from "mongoose";
import { transitions } from "./domain.mjs";
const O = mongoose.Schema.Types.ObjectId;
function model(name, fields, indexes = []) {
  const schema = new mongoose.Schema(fields, {
    timestamps: true,
    optimisticConcurrency: true,
    strict: "throw",
  });
  for (const index of indexes) schema.index(index);
  return mongoose.model(name, schema);
}
const base = {
  name: { type: String, required: true },
  active: { type: Boolean, default: true },
};
export const Category = model("Category", {
  ...base,
  description: String,
  examples: [String],
  image: String,
  pricePerKg: { type: Number, required: true, min: 0 },
});
export const Area = model("Area", base);
export const Center = model("Center", { ...base, address: String });
for (const m of [Category, Area, Center])
  m.schema.index(
    { name: 1 },
    { unique: true, collation: { locale: "en", strength: 2 } },
  );
export const Operator = model("Operator", {
  name: String,
  phone: String,
  image: String,
  email: String,
  user: { type: O, unique: true, required: true },
  areas: [O],
  active: { type: Boolean, default: true },
});
export const WasteUpload = model("WasteUpload", {
  customer: O,
  category: O,
  image: String,
  expiresAt: { type: Date, expires: 0 },
});
export const paymentStatuses = ["UNPAID", "PENDING", "PAID", "FAILED"];
export const Request = model(
  "CollectionRequest",
  {
    customer: { type: O, required: true },
    operator: O,
    area: O,
    areaName: String,
    preferredDate: String,
    timeSlot: String,
    instructions: String,
    collectionNotes: String,
    collectedAt: Date,
    address: String,
    status: {
      type: String,
      enum: Object.keys(transitions),
      default: "REQUESTED",
    },
    paymentStatus: {
      type: String,
      enum: paymentStatuses,
      required: true,
      default: function () {
        return this.isNew ? "UNPAID" : undefined;
      },
    },
    items: [
      {
        _id: false,
        category: O,
        name: String,
        pricePerKg: Number,
        estimatedGrams: Number,
        description: String,
        image: String,
        actualGrams: Number,
        discardedGrams: { type: Number, default: 0 },
        recycledGrams: { type: Number, default: 0 },
      },
    ],
    estimatedFee: Number,
    finalFee: Number,
    checkoutId: String,
    proof: String,
    scheduledAt: Date,
    reason: String,
    history: [{ _id: false, status: String, actor: O, operator: O, at: Date }],
  },
  [
    { customer: 1, createdAt: -1 },
    { operator: 1, status: 1 },
    { status: 1, createdAt: -1 },
  ],
);
export const Payment = model(
  "Payment",
  {
    request: { type: O, unique: true },
    customer: O,
    operator: O,
    amount: Number,
    paidAt: Date,
    method: String,
    confirmedBy: O,
    reference: { type: String, unique: true },
  },
  [{ customer: 1 }],
);
export const Recycling = model(
  "Recycling",
  {
    categoryName: String,
    discardedGrams: Number,
    request: O,
    customer: O,
    operator: O,
    center: O,
    category: O,
    grams: Number,
  },
  [{ request: 1 }, { operator: 1 }],
);
export const Notification = model(
  "Notification",
  {
    event: { type: String, unique: true, sparse: true },
    recipient: O,
    request: O,
    message: String,
    read: { type: Boolean, default: false },
  },
  [{ recipient: 1, createdAt: -1 }],
);

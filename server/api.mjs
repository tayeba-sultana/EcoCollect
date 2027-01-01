import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  Category,
  Area,
  Center,
  Operator,
  Request,
  Notification,
  Payment,
  paymentStatuses,
  Recycling,
} from "./models.mjs";
import { authenticate, allow, scope, provision, users, oid } from "./auth.mjs";
import { id, name, address, check, transitions } from "./domain.mjs";
import { workflow } from "./workflow.mjs";
export const api = Router();
import { publicApi, uploads, categoryForm, hostImage, requestView } from "./services.mjs";
import { checkout } from "./stripe.mjs";
import { legacyIds, resolvePaymentStatus } from "./payment-status.mjs";
import { dashboard } from "./analytics.mjs";
api.use(publicApi);
api.use(authenticate);
api.use(allow("admin", "operator", "customer"));
api.use(checkout, uploads);
api.use(workflow);
const admin = allow("admin");
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
api.patch("/customers/:id", admin, async (req, res) => {
  const { active } = z.strictObject({ active: z.boolean() }).parse(req.body);
  const customer = await users.findOneAndUpdate(
    { _id: oid(id.parse(req.params.id)), role: "customer" },
    { $set: { active, updatedAt: new Date() } },
    { returnDocument: "after", projection: { name: 1, email: 1, active: 1 } },
  );
  check(customer, 404, "Customer not found");
  res.json(customer);
});
const dates = { from: z.iso.date(), to: z.iso.date() };
const midnight = (day) => Date.parse(day + "T00:00:00+06:00");
function range(from, to) {
  check(!from || !to || from <= to, 400, "Invalid date range");
  return {
    ...(from && { $gte: new Date(midnight(from)) }),
    ...(to && { $lt: new Date(midnight(to) + 86400000) }),
  };
}
const integer = z.string().regex(/^[1-9]\d*$/).transform(Number);
const joinRequest = [
  { $lookup: { from: Request.collection.name, localField: "request", foreignField: "_id", as: "pickup" } },
  { $set: { pickup: { $first: "$pickup" } } },
];
function paymentFields(status, period, assignment) {
  return [
    { $set: { paidAt: { $ifNull: ["$paidAt", "$createdAt"] } } },
    ...(period ? [{ $match: { paidAt: period } }] : []),
    ...joinRequest,
    ...assignment,
    { $set: { paymentStatus: { $ifNull: ["$pickup.paymentStatus", {
      $switch: {
        branches: [
          { case: { $and: [
            { $eq: ["$customer", "$pickup.customer"] },
            { $gt: ["$pickup.finalFee", 0] },
            { $eq: ["$amount", "$pickup.finalFee"] },
            { $eq: [{ $ifNull: ["$confirmedBy", null] }, null] },
            { $regexMatch: { input: { $ifNull: ["$reference", ""] }, regex: /^pi_.+/ } },
          ] }, then: "PAID" },
          { case: { $and: ["$pickup.checkoutId", { $eq: ["$pickup.status", "AWAITING_PAYMENT"] }] }, then: "PENDING" },
        ],
        default: "UNPAID",
      },
    }] } } },
    { $unset: "pickup" },
    ...(status ? [{ $match: { paymentStatus: status } }] : []),
  ];
}
function recyclingFields(status, assignment) {
  return [
    ...joinRequest,
    ...assignment,
    { $set: {
      line: { $first: { $filter: {
        input: "$pickup.items", as: "item", cond: { $eq: ["$$item.category", "$category"] },
      } } },
      discardedGrams: { $ifNull: ["$discardedGrams", 0] },
    } },
    { $set: {
      actualGrams: "$line.actualGrams",
      processedGrams: { $add: ["$grams", "$discardedGrams"] },
      processingStatus: { $switch: {
        branches: [
          { case: { $not: [{ $gt: ["$line.actualGrams", 0] }] }, then: "PENDING" },
          { case: { $eq: [{ $sum: ["$line.recycledGrams", "$line.discardedGrams"] }, "$line.actualGrams"] }, then: "PROCESSED" },
        ],
        default: "PENDING",
      } },
    } },
    { $unset: ["pickup", "line"] },
    ...(status ? [{ $match: { processingStatus: status } }] : []),
  ];
}
function linkedRecordFields(Model, actor, status, period) {
  const assignment = actor.role === "operator"
    ? [{ $match: { "pickup.operator": actor._id } }] : [];
  return Model === Payment
    ? paymentFields(status, period, assignment)
    : recyclingFields(status, assignment);
}
function browse(path, Model, access, search, filters = {}, sorts = []) {
  const query = z.strictObject({
    page: integer.pipe(z.number().max(10000)).default(1),
    limit: integer.pipe(z.number().max(100)).default(20),
    sort: z.enum(["createdAt", ...sorts]).default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
    q: z.string().trim().min(1).max(80).optional(),
    ...z.object(filters).partial().shape,
  });
  api.get("/" + path, async (req, res) => {
    const { page, limit, sort, order, q, from, to, pickupDate, processingStatus, ...where } = query.parse(req.query);
    Object.assign(where, access(req.actor));
    if (pickupDate) where.scheduledAt = range(pickupDate, pickupDate);
    const period = from || to ? range(from, to) : null;
    if (period && Model === Request) where.createdAt = period;
    if (q) {
      const pattern = new RegExp(RegExp.escape(q), "i");
      where.$or = search.map((key) => ({ [key]: pattern }));
      if (id.safeParse(q).success) where.$or.push({ _id: q });
      if ((Model === Request || Model === Payment) && /^#?[a-f0-9]{1,24}$/i.test(q)) {
        where.$or.push({ $expr: { $regexMatch: {
          input: { $toString: Model === Request ? "$_id" : "$request" },
          regex: q.replace(/^#/, "").toLowerCase() + "$",
        } } });
      }
      if (Model === Request && req.actor.role !== "customer") {
        const customers = await Customer.distinct("_id", { role: "customer", name: pattern });
        where.$or.push({ customer: { $in: customers } });
      }
    }
    const ordering = { [sort]: order === "asc" ? 1 : -1, _id: 1 };
    const offset = (page - 1) * limit;
    if (Model === Payment || Model === Recycling) {
      const { paymentStatus } = where;
      delete where.paymentStatus;
      const derived = linkedRecordFields(Model, req.actor, paymentStatus ?? processingStatus, period);
      const [result] = await Model.aggregate([
        { $match: where },
        ...derived,
        { $facet: {
          data: [{ $sort: ordering }, { $skip: offset }, { $limit: limit }],
          counts: [{ $count: "total" }],
        } },
      ]);
      return res.json({ data: result.data, total: result.counts[0]?.total ?? 0, page, limit });
    }
    if (Model === Request && where.paymentStatus) {
      const { paymentStatus } = where;
      delete where.paymentStatus;
      const ids = await legacyIds(where, paymentStatus);
      where.$and = [{ $or: [{ paymentStatus }, { paymentStatus: null, _id: { $in: ids } }] }];
    }
    const [data, total] = await Promise.all([
      Model.find(
        where,
        Model === Customer ? "name email active createdAt" : undefined,
      )
        .sort(ordering)
        .skip(offset)
        .limit(limit)
        .lean(),
      Model.countDocuments(where),
    ]);
    if (Model === Request) {
      await Promise.all(data.map((r) => resolvePaymentStatus(r)));
      if (req.actor.role !== "customer") {
        const names = await Customer.find({ _id: { $in: data.map(r => r.customer) }, role: "customer" }, "name").lean();
        const byId = new Map(names.map(r => [String(r._id), r.name]));
        for (const row of data) row.customerName = byId.get(String(row.customer));
      }
    }
    res.json({ data: Model === Request ? data.map(requestView) : data, total, page, limit });
  });
  api.get("/" + path + "/:id", async (req, res) => {
    if (Model === Payment || Model === Recycling) {
      const [record] = await Model.aggregate([
        { $match: { _id: oid(id.parse(req.params.id)), ...access(req.actor) } },
        ...linkedRecordFields(Model, req.actor),
      ]);
      check(record, 404, "Not found");
      return res.json(record);
    }
    const item = await Model.findOne(
      { _id: id.parse(req.params.id), ...access(req.actor) },
      Model === Customer ? "name email active createdAt" : undefined,
    );
    check(item, 404, "Not found");
    if (Model === Request) {
      await resolvePaymentStatus(item);
      const view = requestView(item);
      if (item.operator) view.operatorName = (await Operator.findOne({ user: item.operator }, "name"))?.name;
      if (!view.areaName && item.area) view.areaName = (await Area.findById(item.area, "name"))?.name;
      return res.json(view);
    }
    if (Model === Operator && req.actor.role === "admin") {
      const [stats] = await Request.aggregate([
        { $match: { operator: item.user } },
        { $group: { _id: null, assigned: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
          grams: { $sum: { $sum: "$items.actualGrams" } } } },
      ]);
      const coverage = await Area.find({ _id: { $in: item.areas } }, "name");
      return res.json({ ...item.toObject(), coverage, stats: stats ?? { assigned: 0, completed: 0, grams: 0 } });
    }
    res.json(item);
  });
}
const Customer = mongoose.model(
  "Customer",
  new mongoose.Schema(
    {
      role: String,
      name: String,
      email: String,
      active: Boolean,
      createdAt: Date,
    },
    { collection: "user", autoCreate: false },
  ),
);
browse(
  "customers",
  Customer,
  (actor) => {
    check(actor.role === "admin", 403, "Access denied");
    return { role: "customer" };
  },
  ["name", "email"],
  { active: flag },
  ["name"],
);
const catalog = (actor) => (actor.role === "admin" ? {} : { active: true });
for (const [path, Model, extra] of [
  [
    "categories",
    Category,
    {
      pricePerKg: z.number().int().min(1).max(100000000),
      description: z.string().trim().min(1).max(1000),
      examples: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
    },
  ],
  ["areas", Area, {}],
  ["centers", Center, { address }],
]) {
  const schema = z.strictObject({
    name,
    active: z.boolean().optional(),
    ...extra,
  });
  browse(path, Model, catalog, Model === Center ? ["name", "address"] : ["name"], { active: flag }, [
    "name",
    ...(Model === Category ? ["pricePerKg"] : []),
    ...(Model === Center ? ["address"] : []),
  ]);
  api.post("/" + path, admin, ...(Model === Category ? [categoryForm] : []), async (req, res) => {
    const input = schema.parse(catalogBody(req));
    if (Model === Category) {
      check(req.file, 400, "Choose a category image");
      input.image = await hostImage(req.file);
    }
    res.status(201).json(await Model.create(input));
  });
  manage(path, Model, schema.partial());
}
function catalogBody(req) {
  if (!req.is("multipart/form-data")) return req.body;
  const { data } = z.strictObject({ data: z.string().optional() }).parse(req.body);
  try {
    return JSON.parse(data ?? "{}");
  } catch {
    check(false, 400, "Invalid category information");
  }
}
function manage(path, Model, schema) {
  api
    .route("/" + path + "/:id")
    .patch(admin, ...(Model === Category ? [categoryForm] : []), update)
    .delete(admin, update);
  async function update(req, res) {
    const changes =
      req.method === "DELETE" ? { active: false } : schema.parse(catalogBody(req));
    const key = id.parse(req.params.id);
    if (Model === Category && req.file) {
      check(await Category.exists({ _id: key }), 404, "Category unavailable");
      changes.image = await hostImage(req.file);
    }
    check(Object.keys(changes).length);
    if (changes.areas) await validateAreas(changes.areas);
    const item = await mongoose.connection.transaction(async session => {
      const row = await Model.findById(key).session(session);
      check(row, 404, "Not found");
      if (req.method === "DELETE" && Model !== Center && !await referenced(Model, row, session)) {
        if (Model === Operator) await removeAccount(row.user, session);
        await row.deleteOne({ session });
        return { deleted: true };
      }
      if (Model === Operator) {
        if (changes.areas) await reserveAreas(changes.areas, session);
        const { areas, ...account } = changes;
        const changedEmail = account.email && account.email !== row.email;
        if (changedEmail) account.emailVerified = false;
        const result = await users.updateOne({ _id: row.user, role: "operator" },
          { $set: { ...account, updatedAt: new Date() } }, { session });
        check(result.matchedCount, 409, "Operator account unavailable");
        if (changedEmail || changes.active === false)
          await mongoose.connection.db.collection("session").deleteMany({ userId: row.user }, { session });
      }
      row.set(changes);
      return row.save({ session });
    });
    res.json(item);
  }
}
async function referenced(Model, row, session) {
  const exists = (model, filter) => model.exists(filter).session(session);
  if (Model === Category)
    return await exists(Request, { "items.category": row._id }) || exists(Recycling, { category: row._id });
  if (Model === Area)
    return await exists(Request, { area: row._id }) || exists(Operator, { areas: row._id });
  const operator = row.user;
  return await exists(Request, { $or: [{ operator }, { "history.actor": operator }, { "history.operator": operator }] }) ||
    await exists(Notification, { recipient: operator }) ||
    await exists(Recycling, { operator }) || exists(Payment, { operator });
}
async function removeAccount(userId, session) {
  const result = await users.deleteOne({ _id: userId, role: "operator" }, { session });
  check(result.deletedCount, 409, "Operator account unavailable");
  for (const name of ["session", "account"])
    await mongoose.connection.db.collection(name).deleteMany({ userId }, { session });
}
async function reserveAreas(ids, session) {
  const result = await Area.updateMany({ _id: { $in: ids }, active: true },
    { $inc: { __v: 1 } }, { session, timestamps: false });
  check(result.matchedCount === ids.length, 400, "Invalid service areas");
}
const areas = z
  .array(id)
  .min(1)
  .max(100)
  .refine((a) => new Set(a).size === a.length);
async function validateAreas(ids) {
  check(
    (await Area.countDocuments({ _id: { $in: ids }, active: true })) ===
      ids.length,
    400,
    "Invalid service areas",
  );
}
const contact = { name, email: z.email().toLowerCase(), phone: z.string().regex(/^\+?[0-9]{7,15}$/).optional() };
const operatorSchema = z.strictObject({ ...contact, areas, active: z.boolean() });
api.post("/operators", admin, async (req, res) => {
  const { areas: ids, ...credentials } = z
    .strictObject({
      ...contact,
      password: z.string().min(12).max(128),
      areas,
    })
    .parse(req.body);
  await validateAreas(ids);
  const user = await provision("operator", credentials);
  let profile;
  try {
    profile = await mongoose.connection.transaction(async session => {
      await reserveAreas(ids, session);
      const { name, email, phone } = credentials;
      return new Operator({ user, areas: ids, name, email, phone }).save({ session });
    });
  } catch (error) {
    await mongoose.connection.transaction(async session => {
      if (!await Operator.exists({ user }).session(session)) await removeAccount(user, session);
    });
    throw error;
  }
  res.status(201).json(profile);
});
manage("operators", Operator, operatorSchema.partial());
browse(
  "operators",
  Operator,
  (actor) => {
    check(actor.role !== "customer", 403, "Access denied");
    return actor.role === "admin" ? {} : { user: actor._id };
  },
  ["name", "email"],
  { areas: id, active: flag },
  ["name"],
);
browse(
  "requests",
  Request,
  scope,
  ["address", "items.name"],
  {
    status: z.enum(Object.keys(transitions)),
    paymentStatus: z.enum(paymentStatuses),
    area: id,
    operator: id,
    customer: id,
    ...dates,
    pickupDate: z.iso.date(),
  },
  ["estimatedFee", "finalFee", "scheduledAt"],
);
// Aggregations do not cast query strings to ObjectIds.
const objectId = id.transform(oid);
browse("payments", Payment, scope, ["reference"], {
  request: objectId, paymentStatus: z.enum(paymentStatuses), ...dates,
}, ["amount", "paidAt"]);
browse(
  "recycling",
  Recycling,
  scope,
  ["categoryName"],
  { request: objectId, category: objectId, center: objectId,
    processingStatus: z.enum(["PENDING", "PROCESSED"]) },
  ["grams", "discardedGrams", "actualGrams", "processedGrams"],
);
browse(
  "notifications",
  Notification,
  (a) => ({ recipient: a._id }),
  ["message"],
  { read: flag },
);
api.patch("/notifications/:id/read", async (req, res) => {
  const item = await Notification.findOneAndUpdate(
    { _id: id.parse(req.params.id), recipient: req.actor._id },
    { read: true },
    { returnDocument: "after" },
  );
  check(item, 404, "Not found");
  res.json(item);
});
api.get("/dashboard", allow("admin", "customer", "operator"), async (req, res) => {
  res.json(await dashboard(req.actor));
});

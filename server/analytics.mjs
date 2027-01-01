import { scope, users } from "./auth.mjs";
import { Area, Category, Center, Notification, Operator, Payment, Recycling, Request } from "./models.mjs";

const kg = (field) => ({ $divide: [field, 1000] });
const month = (date) => ({
  $dateToString: { date, format: "%Y-%m", timezone: "Asia/Dhaka" },
});
const collected = { $match: {
  status: { $in: ["COLLECTED", "AWAITING_PAYMENT", "PAID", "COMPLETED"] },
} };

// Preserve all historical names for one ID. Only consult the catalog for
// records predating snapshots. Inactive catalog entries still count.
function names(model, fallback) {
  return [
    { $lookup: { from: model.collection.name, localField: "_id", foreignField: "_id", as: "catalog" } },
    { $set: { name: { $ifNull: [
      { $arrayElemAt: ["$names", 0] },
      { $arrayElemAt: ["$catalog.name", 0] },
      fallback,
    ] } } },
    { $unset: "catalog" },
    { $sort: { name: 1, _id: 1 } },
  ];
}

function collections(actor) {
  const facets = {
    statuses: [
      { $group: {
        _id: "$status", count: { $sum: 1 },
        estimatedFees: { $sum: "$estimatedFee" }, finalFees: { $sum: "$finalFee" },
      } },
      { $sort: { _id: 1 } },
    ],
    totals: [
      collected,
      { $group: { _id: null, count: { $sum: 1 }, grams: { $sum: "$weight" } } },
      { $project: { _id: 0, count: 1, kg: kg("$grams") } },
    ],
  };
  if (actor.role !== "customer") {
    facets.categories = [
      collected,
      { $unwind: "$items" },
      { $match: { "items.actualGrams": { $gt: 0 } } },
      { $group: {
        _id: "$items.category", names: { $addToSet: "$items.name" },
        grams: { $sum: "$items.actualGrams" },
      } },
      { $project: { names: 1, kg: kg("$grams") } },
      ...names(Category, "Unknown category"),
    ];
    facets.monthlyCollections = [
      collected,
      // Reassignment can append another event with the same status.
      { $set: { events: { $filter: {
        input: "$history", as: "event", cond: { $eq: ["$$event.status", "COLLECTED"] },
      } } } },
      { $set: { collectedAt: { $min: "$events.at" } } },
      { $match: { collectedAt: { $type: "date" } } },
      { $group: { _id: month("$collectedAt"), count: { $sum: 1 }, grams: { $sum: "$weight" } } },
      { $project: { count: 1, kg: kg("$grams") } },
      { $sort: { _id: 1 } },
    ];
  }
  if (actor.role === "admin") {
    facets.areas = [
      collected,
      { $group: {
        _id: "$area", names: { $addToSet: "$areaName" },
        count: { $sum: 1 }, grams: { $sum: "$weight" },
      } },
      { $project: { names: 1, count: 1, kg: kg("$grams") } },
      ...names(Area, "Unknown area"),
    ];
  }
  return Request.aggregate([
    { $match: scope(actor) },
    { $set: { weight: { $sum: "$items.actualGrams" } } },
    { $facet: facets },
  ]);
}

function revenue(actor) {
  const facets = {
    payments: [{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: "$payment.amount" } } }],
  };
  if (actor.role === "admin") {
    facets.monthlyRevenue = [
      { $group: {
        _id: month({ $ifNull: ["$payment.paidAt", "$payment.createdAt"] }),
        count: { $sum: 1 }, total: { $sum: "$payment.amount" },
      } },
      { $sort: { _id: 1 } },
    ];
  }
  // Start with the current assignment, including when a paid request has
  // been reassigned. Legacy payments follow the same checks as backfill.
  return Request.aggregate([
    { $match: {
      ...scope(actor), status: { $in: ["PAID", "COMPLETED"] },
      paymentStatus: { $in: ["PAID", null] }, finalFee: { $gt: 0 },
    } },
    { $lookup: { from: Payment.collection.name, localField: "_id", foreignField: "request", as: "payment" } },
    { $unwind: "$payment" },
    { $match: {
      "payment.reference": /^pi_.+/, "payment.confirmedBy": null,
      $expr: { $and: [
        { $eq: ["$payment.customer", "$customer"] },
        { $eq: ["$payment.amount", "$finalFee"] },
      ] },
    } },
    { $facet: facets },
  ]);
}

const quantities = {
  recycled: { $sum: "$grams" },
  discarded: { $sum: "$discardedGrams" },
};
const weights = {
  recycledKg: kg("$recycled"),
  nonRecycledKg: kg("$discarded"),
  processedKg: kg({ $add: ["$recycled", "$discarded"] }),
};
function processing(actor) {
  const facets = {
    recycling: [{ $group: { _id: "$category", grams: { $sum: "$grams" } } }],
  };
  if (actor.role === "admin") {
    facets.processing = [
      { $group: { _id: null, ...quantities } },
      { $project: { _id: 0, ...weights } },
    ];
    facets.centers = [
      { $group: {
        _id: { $ifNull: ["$center", null] },
        requests: { $addToSet: "$request" }, ...quantities,
      } },
      { $project: { ...weights, count: { $size: { $setDifference: ["$requests", [null]] } } } },
      ...names(Center, { $cond: [{ $eq: ["$_id", null] }, "No center selected", "Unknown center"] }),
    ];
    return Recycling.aggregate([{ $facet: facets }]);
  }
  return Request.aggregate([
    { $match: scope(actor) },
    { $lookup: { from: Recycling.collection.name, localField: "_id", foreignField: "request", as: "records" } },
    { $unwind: "$records" },
    { $replaceWith: "$records" },
    { $facet: facets },
  ]);
}

export async function dashboard(actor) {
  const [[requests], [income], [waste], unread] = await Promise.all([
    collections(actor), revenue(actor), processing(actor),
    Notification.countDocuments({ recipient: actor._id, read: false }),
  ]);
  const result = {
    ...requests, ...income, ...waste, unread,
    totals: requests.totals[0] ?? { count: 0, kg: 0 },
    payments: income.payments[0] ?? { count: 0, total: 0 },
  };
  if (actor.role === "admin") {
    result.processing = waste.processing[0] ?? { recycledKg: 0, nonRecycledKg: 0, processedKg: 0 };
    [result.customers, result.operators, result.activeOperators] = await Promise.all([
      users.countDocuments({ role: "customer" }),
      Operator.countDocuments(), Operator.countDocuments({ active: true }),
    ]);
  }
  return result;
}

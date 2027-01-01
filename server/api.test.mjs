import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
test("authenticated collection lifecycle and authorization", async (t) => {
  process.env.MONGOMS_DOWNLOAD_DIR ??= join(tmpdir(), "eco-mongodb");
  const rs = await MongoMemoryReplSet.create({
    binary: { version: "8.0.16" },
    replSet: { count: 1 },
  });
  let server;
  t.after(async () => {
    server?.close();
    await mongoose.disconnect();
    await rs.stop();
  });
  const password = randomBytes(24).toString("hex");
  const origin = "http://localhost:3000";
  Object.assign(process.env, {
    NODE_ENV: "test",
    STRIPE_SECRET_KEY: "sk_test_mock",
    STRIPE_WEBHOOK_SECRET: "whsec_mock",
    GEMINI_API_KEY: "",
    MONGODB_URI: rs.getUri("test"),
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: "http://localhost:5000",
    CLIENT_ORIGIN: origin,
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: password,
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: password,
  });
  const { default: app } = await import("./index.mjs");
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  async function call(
    path,
    token,
    body,
    expected = 200,
    method = body ? "POST" : "GET",
    cookie,
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        origin,
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(
      response.status,
      expected,
      path + " " + (data.error ?? data.message ?? response.status),
    );
    if (path.includes("sign-in"))
      return response.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
    return data;
  }
  async function login(email) {
    const cookie = await call("/api/auth/sign-in/email", null, {
      email,
      password,
    });
    if (email === "customer@example.com")
      await call(
        "/api/auth/update-user",
        null,
        { role: "admin" },
        400,
        "POST",
        cookie,
      );
    const { token } = await call(
      "/api/auth/token",
      null,
      undefined,
      200,
      "GET",
      cookie,
    );
    assert.ok(token);
    return token;
  }
  await call("/health");
  await call("/api/dashboard", "invalid", undefined, 401);
  for (const args of [[], ["admin"]])
    execFileSync(process.execPath, ["seed.mjs", ...args]);
  const admin = await login(process.env.ADMIN_EMAIL);
  const register = async (email) => {
    const result = await call("/api/auth/sign-up/email", null, {
      email,
      password,
      name: "Tester",
      phone: "+8801700000000",
      role: "admin",
    });
    assert.equal(result.user.role, "customer");
    assert.equal(result.user.phone, "+8801700000000");
    return login(email);
  };
  const customer = await register("customer@example.com");
  const other = await register("another@example.com");
  const area = (await call("/api/areas?q=Mir", customer)).data[0]._id;
  const center = (await call("/api/centers", customer)).data[0]._id;
  const cats = (
    await call("/api/categories?sort=name&order=asc&limit=2", customer)
  ).data;
  const items = cats.map((c) => ({ category: c._id, estimatedGrams: 1000 }));
  const staff = {
    name: "Driver",
    email: "driver@example.com",
    password,
    areas: [area],
  };
  await call("/api/operators", customer, staff, 403);
  const profile = await call("/api/operators", admin, staff, 201);
  const operator = await login(staff.email);
  const create = () =>
    call("/api/requests", customer, { area, items, address: "House 1" }, 201);
  const request = await create();
  assert.equal(request.paymentStatus, "UNPAID");
  assert.equal(request.estimatedFee, 1500);
  const path = "/api/requests/" + request._id;
  await call(path, other, undefined, 404);
  await call(path, operator, undefined, 404);
  await call(
    "/api/categories/" + cats[0]._id,
    admin,
    { pricePerKg: 123 },
    200,
    "PATCH",
  );
  const change = (token, status, extra = {}, expected = 200) =>
    call(path + "/status", token, { status, ...extra }, expected, "PATCH");
  await change(customer, "APPROVED", { operator: profile.user }, 403);
  await change(admin, "APPROVED", { operator: profile.user });
  await change(operator, "COLLECTED", {}, 409);
  await change(operator, "SCHEDULED", {
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
  });
  await change(operator, "COLLECTED");
  const billed = await change(operator, "AWAITING_PAYMENT", {
    items: items.map(({ category }) => ({ category, actualGrams: 500 })),
  });
  assert.equal(billed.finalFee, 750);
  await change(customer, "PAID", { reference: "cash-1" }, 403);
  await change(admin, "PAID", { reference: "cash-1" }, 403);
  assert.equal(billed.paymentStatus, "UNPAID");
  await call(path + "/checkout", other, {}, 404);
  await call("/api/public");
  await call("/api/chat", null, {}, 503);
  // Exercise the settlement boundary using an isolated transaction fixture.
  const { settle, stripe } = await import("./stripe.mjs");
  const { Request, Payment } = await import("./models.mjs");
  const { backfill } = await import("./payment-status.mjs");
  let current;
  const sessions = stripe.checkout.sessions;
  t.mock.method(sessions, "create", async (input) => {
    current = {
      id: randomBytes(12).toString("hex"),
      metadata: input.metadata,
      currency: input.line_items[0].price_data.currency,
      amount_total: input.line_items[0].price_data.unit_amount,
      status: "open", payment_status: "unpaid", livemode: false,
      mode: "payment", url: "https://example.invalid/checkout",
      payment_intent: "pi_mock",
    };
    return current;
  });
  t.mock.method(sessions, "retrieve", async (id) => {
    assert.equal(id, current.id);
    return current;
  });
  async function event(type, object, valid = true) {
    const payload = JSON.stringify({
      id: randomBytes(12).toString("hex"), type, livemode: false, data: { object },
    });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload, secret: process.env.STRIPE_WEBHOOK_SECRET,
    });
    const response = await fetch(base + "/api/stripe/webhook", {
      method: "POST", body: payload,
      headers: { "content-type": "application/json", "stripe-signature": valid ? signature : "bad" },
    });
    assert.equal(response.status, valid ? 200 : 400);
  }
  const start = () => call(path + "/checkout", customer, {});
  const read = () => call(path, customer);
  const filter = (value) => call("/api/requests?paymentStatus=" + value, admin);
  await call(path + "/status", operator, { status: "PAID", paymentStatus: "PAID" }, 403, "PATCH");
  await start();
  assert.equal((await read()).paymentStatus, "PENDING");
  assert.equal((await filter("PENDING")).total, 1);
  assert.equal((await filter("PAID")).total, 0);
  // Leaving Checkout via the cancel URL is not evidence of settlement.
  assert.equal((await call(path + "/verify", customer, { paymentStatus: "PAID" })).paid, false);
  await start();
  assert.equal(sessions.create.mock.callCount(), 1);
  const failed = { id: current.payment_intent, metadata: current.metadata };
  await event("payment_intent.payment_failed", failed, false);
  assert.equal((await read()).paymentStatus, "PENDING");
  await event("payment_intent.payment_failed", failed);
  assert.equal((await read()).paymentStatus, "FAILED");
  await start();
  assert.equal((await read()).paymentStatus, "PENDING");
  current.status = "expired";
  const expired = current;
  await event("checkout.session.expired", expired);
  assert.equal((await read()).paymentStatus, "FAILED");
  await start();
  assert.notEqual(current.id, expired.id);
  await event("checkout.session.expired", expired);
  assert.equal((await read()).paymentStatus, "PENDING");
  const previousId = current.id;
  current.status = "complete";
  current.payment_intent = { status: "requires_payment_method" };
  await event("checkout.session.async_payment_failed", current);
  assert.equal((await read()).paymentStatus, "FAILED");
  await start();
  assert.notEqual(current.id, previousId);
  assert.equal((await read()).paymentStatus, "PENDING");
  const session = {
    id: current.id,
    livemode: false,
    mode: "payment",
    metadata: { request: request._id, customer: request.customer },
    payment_status: "paid",
    status: "complete",
    currency: "bdt",
    amount_total: billed.finalFee,
    payment_intent: {
      id: "pi_" + randomBytes(16).toString("hex"),
      amount_received: billed.finalFee,
      currency: "bdt",
      status: "succeeded",
      livemode: false,
    },
  };
  await assert.rejects(settle({ ...session, livemode: true }));
  await assert.rejects(settle({ ...session, amount_total: 1 }));
  assert.equal(await settle({ ...session, payment_status: "unpaid" }), false);
  assert.equal(await Payment.countDocuments(), 0);
  current = session;
  await event("checkout.session.completed", session);
  assert.equal((await call(path + "/verify", customer, {})).paid, true);
  await event("checkout.session.expired", session);
  assert.equal((await read()).status, "PAID");
  assert.equal((await read()).paymentStatus, "PAID");
  assert.equal(await Payment.countDocuments(), 1);
  await change(operator, "COMPLETED", {}, 409);
  const recycle = { category: cats[0]._id, center, grams: 300 };
  await call(path + "/recycling", operator, recycle, 201);
  await call(path + "/recycling", operator, recycle, 400);
  await call(
    path + "/recycling",
    operator,
    { ...recycle, grams: 0, discardedGrams: 200 },
    201,
  );
  await call(
    path + "/recycling",
    operator,
    { ...recycle, category: cats[1]._id, grams: 500 },
    201,
  );
  const unset = () => Request.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(request._id) }, { $unset: { paymentStatus: "" } },
  );
  await unset();
  assert.equal((await read()).paymentStatus, "PAID");
  assert.equal((await filter("PAID")).total, 1);
  assert.equal((await change(operator, "COMPLETED")).paymentStatus, "PAID");
  await unset();
  assert.equal((await backfill()).updated, 0);
  assert.equal((await backfill(true)).updated, 1);
  assert.equal((await backfill(true)).updated, 0);
  assert.equal((await read()).paymentStatus, "PAID");
  const legacy = await create();
  const legacyId = new mongoose.Types.ObjectId(legacy._id);
  await Request.collection.updateOne(
    { _id: legacyId }, { $unset: { paymentStatus: "" }, $set: { status: "COMPLETED" } },
  );
  assert.equal((await call("/api/requests/" + legacy._id, customer)).paymentStatus, "UNPAID");
  assert.equal((await backfill()).review, 1);
  assert.equal((await filter("PAID")).total, 1);
  for (const token of [admin, customer, operator])
    assert.equal((await call("/api/dashboard", token)).payments.total, 750);
  assert.equal((await call("/api/payments", other)).total, 0);
  await call(
    "/api/operators/" + profile._id,
    admin,
    { active: false },
    200,
    "PATCH",
  );
  await call("/api/dashboard", operator, undefined, 403);
  for (const [token, status] of [
    [customer, "CANCELLED"],
    [admin, "REJECTED"],
  ]) {
    await call(
      "/api/requests/" + (await create())._id + "/status",
      token,
      { status, reason: "Test reason" },
      200,
      "PATCH",
    );
  }
});

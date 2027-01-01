import test from "node:test";
import sharp from "sharp";
import { v2 as cloud } from "cloudinary";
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
    CLOUDINARY_CLOUD_NAME: "mock",
    CLOUDINARY_API_KEY: "mock",
    CLOUDINARY_API_SECRET: "mock",
    STRIPE_SECRET_KEY: "sk_test_mock",
    STRIPE_WEBHOOK_SECRET: "whsec_mock",
    CHAT_BACKEND: "off",
    CHAT_MODE: "generative",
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
        ...(body instanceof FormData ? {} : { "content-type": "application/json" }),
        ...(cookie ? { cookie } : {}),
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: body instanceof FormData ? body : JSON.stringify(body),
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
  const cookies = new Map();
  async function login(email, secret = password) {
    const cookie = await call("/api/auth/sign-in/email", null, {
      email,
      password: secret,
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
    cookies.set(token, cookie);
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
  async function activate(email) {
    const temporary = await login(email);
    await call("/api/dashboard", temporary, undefined, 403);
    const newPassword = randomBytes(20).toString("hex");
    await call("/api/auth/change-password", null, {
      currentPassword: password, newPassword, revokeOtherSessions: true,
    }, 200, "POST", cookies.get(temporary));
    return login(email, newPassword);
  }
  const operator = await activate(staff.email);
  const spare = { ...staff, email: "unassigned@example.com" };
  const secondProfile = await call("/api/operators", admin, spare, 201);
  const unassigned = await activate(spare.email);
  const stats = (token) => call("/api/dashboard", token);
  await t.test("empty dashboard returns zero totals and empty reports", async () => {
    const empty = await stats(admin);
    assert.deepEqual(empty.totals, { count: 0, kg: 0 });
    assert.equal(empty.payments.total, 0);
    assert.equal(empty.processing.processedKg, 0);
    for (const key of ["categories", "monthlyCollections", "monthlyRevenue", "areas", "centers", "statuses"])
      assert.deepEqual(empty[key], []);
  });
  const uploaded = [];
  let hostFailure = false;
  t.mock.method(cloud.uploader, "upload_stream", (options, done) => ({
    end(buffer) {
      if (hostFailure) return done(new Error("Mock service unavailable"));
      uploaded.push(buffer);
      done(null, { type: options.type, public_id: "ecocollect/" + uploaded.length,
        secure_url: "https://res.cloudinary.com/mock/image/upload/" + uploaded.length + ".jpg" });
    },
  }));
  const pixel = sharp({ create: { width: 5, height: 4, channels: 3, background: "green" } });
  const png = await pixel.png().toBuffer();
  function photo(data, bytes = png, type = "image/png") {
    const form = new FormData();
    if (data) form.set("data", JSON.stringify(data));
    form.set("image", new Blob([bytes], { type }), "photo");
    return form;
  }
  const category = {
    name: "Metal", pricePerKg: 120, description: "Clean metal packaging",
    examples: ["Cans", "Tins"], active: true,
  };
  const categories = "/api/categories";
  await call(categories, customer, photo(category), 403);
  await call(categories, admin, category, 400);
  await call(categories, admin, { ...category, image: "https://example.invalid" }, 400);
  const metal = await call(categories, admin, photo(category), 201);
  assert.ok(metal.image);
  const metalPath = categories + "/" + metal._id;
  const replace = await call(metalPath, admin, photo({ name: "Metals" }), 200, "PATCH");
  assert.notEqual(replace.image, metal.image);
  const catalog = async () => (await call("/api/public")).categories.find((x) => x._id === metal._id);
  assert.deepEqual((await catalog()).examples, category.examples);
  assert.equal((await catalog()).image, replace.image);
  await call(metalPath, admin, { active: false }, 200, "PATCH");
  assert.equal(await catalog(), undefined);
  await call(metalPath + "/waste-image", customer, photo(), 404);
  const avatar = "/api/profile/image";
  await call(avatar, admin, photo(), 403);
  await call(avatar, customer, photo(null, Buffer.from("invalid")), 400);
  await call(avatar, customer, photo(null, png, "image/jpeg"), 400);
  await call(avatar, customer, photo(null, Buffer.alloc(3000001)), 400);
  await call(avatar, customer, { image: "https://example.invalid" }, 400);
  await call("/api/auth/update-user", null, { image: "https://example.invalid" },
    400, "POST", cookies.get(customer));
  assert.equal(uploaded.length, 2);
  for (const actor of [customer, operator]) {
    const first = await call(avatar, actor, photo(null, await pixel.jpeg().toBuffer(), "image/jpeg"));
    const second = await call(avatar, actor, photo(null, await pixel.webp().toBuffer(), "image/webp"));
    assert.notEqual(first.image, second.image);
    const cookie = cookies.get(actor);
    hostFailure = true;
    await call(avatar, actor, photo(), 502);
    hostFailure = false;
    const account = await call("/api/auth/get-session", null, undefined, 200, "GET", cookie);
    assert.equal(account.user.image, second.image);
    if (actor === operator) {
      await call("/api/auth/update-user", null, { name: "Updated Driver", phone: "01234567890" },
        200, "POST", cookie);
      const synced = await call("/api/operators/" + profile._id, admin);
      assert.equal(synced.name, "Updated Driver");
      assert.equal(synced.phone, "01234567890");
      assert.equal(synced.image, second.image);
    }
  }
  const waste = categories + "/" + cats[0]._id + "/waste-image";
  await call(waste, operator, photo(), 403);
  const { uploadId } = await call(waste, customer, photo(), 201);
  const preference = { preferredDate: new Date(Date.now()+86400000).toISOString().slice(0,10),
    timeSlot: "Morning", instructions: "Use gate two" };
  const submit = (actor, lines, expected = 400) =>
    call("/api/requests", actor, { ...preference, area, items: lines, address: "House 1" }, expected);
  await submit(other, [{ ...items[0], uploadId }]);
  await submit(customer, [{ ...items[1], uploadId }]);
  await submit(customer, [{ ...items[0], image: metal.image }]);
  const withPhoto = { ...items[0], uploadId, description: "Sorted separately" };
  const create = () =>
    call("/api/requests", customer, { ...preference, area, items, address: "House 1" }, 201);
  const request = await submit(customer, [withPhoto, items[1]], 201);
  assert.equal(request.instructions, preference.instructions);
  assert.equal(request.timeSlot, preference.timeSlot);
  assert.equal(request.preferredDate, preference.preferredDate);
  await call("/api/requests", customer, { ...preference, area, items, address: "House 1", reviewedPrices: [1,2] }, 409);
  await submit(customer, [withPhoto]);
  assert.ok(request.items[0].image);
  assert.equal(request.items[0].description, withPhoto.description);
  assert.equal(request.items[1].image, undefined);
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
  for (const actor of [admin, customer, operator])
    assert.equal((await call(path, actor)).items[0].image, request.items[0].image);
  await call(path + "/proof", operator, photo(), 404);
  await change(operator, "COLLECTED", {}, 409);
  await change(operator, "SCHEDULED", {
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
  });
  await call(path + "/proof", customer, photo(), 403);
  await call(path, unassigned, undefined, 404);
  await call(path + "/proof", unassigned, photo(), 404);
  const proof = await call(path + "/proof", operator, photo());
  assert.ok(proof.proof);
  assert.equal((await call(path, customer)).proof, proof.proof);
  const replacement = await call(path + "/proof", operator, photo());
  assert.notEqual(replacement.proof, proof.proof);
  const afterProof = await call(path, admin);
  assert.equal(afterProof.proof, replacement.proof);
  assert.equal(afterProof.items[0].image, request.items[0].image);
  for (const buffer of uploaded) assert.equal((await sharp(buffer).metadata()).format, "jpeg");
  await t.test("private photo delivery checks ownership and hides Cloudinary locations", async () => {
    const original = globalThis.fetch;
    const mock = t.mock.method(globalThis, "fetch", (url, options) => {
      if (String(url).startsWith(base)) return original(url, options);
      assert.match(url, /^https:\/\/res\.cloudinary\.com\/mock\/image\/authenticated\/s--/);
      return Promise.resolve(new Response(uploaded[0], { headers: { "content-type": "image/jpeg" } }));
    });
    try {
      for (const photo of [afterProof.proof, request.items[0].image]) {
        assert.ok(photo.startsWith("/requests/"));
        await call("/api" + photo, other, undefined, 404);
        await call("/api" + photo, unassigned, undefined, 404);
        await call("/api" + photo, null, undefined, 401);
        const response = await fetch(base + "/api" + photo, { headers: { authorization: "Bearer " + customer } });
        assert.equal(response.status, 200);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), uploaded[0]);
      }
    } finally { mock.mock.restore(); }
  });
  await change(operator, "COLLECTED", { collectedAt: "2099-01-01T00:00:00Z" }, 400);
  const collected = await change(operator, "COLLECTED", { collectionNotes: "All bags collected" });
  assert.equal(collected.collectionNotes, "All bags collected");
  assert.ok(collected.collectedAt);
  await change(customer, "CANCELLED", { reason: "Too late" }, 409);
  await change(admin, "CANCELLED", { reason: "Too late" }, 409);
  await change(operator, "AWAITING_PAYMENT", { items: items.map(({category}) => ({category, actualGrams: 500, pricePerKg: 1})) }, 400);
  await change(operator, "AWAITING_PAYMENT", { items: items.map(({category}) => ({category, actualGrams: 500})), finalFee: 1 }, 400);
  const billed = await change(operator, "AWAITING_PAYMENT", {
    items: items.map(({ category }) => ({ category, actualGrams: 500 })),
  });
  assert.equal(billed.finalFee, 750);
  await change(customer, "PAID", { reference: "cash-1" }, 403);
  await change(admin, "PAID", { reference: "cash-1" }, 403);
  assert.equal(billed.paymentStatus, "UNPAID");
  await call(path + "/checkout", other, {}, 404);
  await call("/api/public");
  await t.test("chat failure isolation and active categories with mocked inference", async () => {
    const chat = (text, status = 200) => call("/api/chat", null,
      { messages: [{ role: "user", text }] }, status);
    await call("/api/chat", null, {}, 400);
    await chat("Can I recycle paper?", 503);
    await call("/health");
    await chat("Show my payment history", 400);
    const greeting = await chat("Hello!");
    assert.equal(greeting.mode, "conversation");
    assert.match(greeting.text, /Hello/);
    const unrelated = await chat("What is the capital of France?");
    assert.equal(unrelated.mode, "conversation");
    assert.match(unrelated.text, /EcoCollect, recycling and waste management/);
    await chat("Hi, show my payment history", 400);
    const { model } = await import("./local-chat.mjs");
    const mock = t.mock.method(model, "infer", async prompt => {
      assert.doesNotMatch(JSON.stringify(prompt), /House 1|customer@example|pi_mock|Metals/);
      return { text: "Keep paper clean and dry for recycling." };
    });
    try {
      const response = await chat("Which categories are accepted? House 1");
      assert.match(response.text, /Keep paper clean/);
      assert.match(response.text, /Paper/);
      assert.doesNotMatch(response.text, /Metals/);
    } finally { mock.mock.restore(); }
  });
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
      latest_charge: { created: Date.parse("2025-12-31T18:01:00Z") / 1000 },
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
  const firstRecord = await call(path + "/recycling", operator, recycle, 201);
  assert.equal(firstRecord.processingStatus, "PENDING");
  const firstPath = "/api/recycling/" + firstRecord._id;
  assert.equal((await call(firstPath, operator)).processingStatus, "PENDING");
  await call(firstPath, other, undefined, 404);
  await t.test("reassignment revokes old operator access to photos, processing and payment", async () => {
    const assignment = path + "/assignment";
    await call(assignment, operator, { operator: secondProfile.user }, 403, "PATCH");
    await call(assignment, admin, { operator: secondProfile.user }, 200, "PATCH");
    await call(path, operator, undefined, 404);
    await call("/api" + afterProof.proof, operator, undefined, 404);
    await call(firstPath, operator, undefined, 404);
    assert.equal((await call("/api/payments", operator)).total, 0);
    assert.equal((await call("/api/recycling", operator)).total, 0);
    await call(path + "/recycling", operator, recycle, 404);
    await call(assignment, admin, { operator: profile.user }, 200, "PATCH");
  });
  assert.equal((await call("/api/recycling?processingStatus=PENDING", operator)).total, 1);
  await call("/api/recycling?processingStatus=PARTIAL", operator, undefined, 400);
  await change(operator, "COMPLETED", {}, 409);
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
  assert.deepEqual((await read()).items.map(x => x.processingStatus), ["PROCESSED", "PROCESSED"]);
  assert.equal((await call(firstPath, customer)).processingStatus, "PROCESSED");
  assert.equal((await call("/api/payments", customer)).data[0].method, "Stripe card");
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
  // All fixtures below belong to the temporary MongoDB replica set.
  const { Area, Category, Recycling } = await import("./models.mjs");
  const { users } = await import("./auth.mjs");
  const second = await users.findOne({ email: "another@example.com" });
  const district = await Area.create({ name: "Old district", active: false });
  await Area.updateOne({ _id: area }, { name: "Renamed area" });
  await Category.updateOne({ _id: cats[0]._id }, { name: "Renamed material" });
  await Request.updateOne(
    { _id: request._id, "history.status": "COLLECTED" },
    { $set: { "history.$.at": new Date("2025-12-31T17:59:00Z") } },
  );
  const baseRequest = { customer: second._id, operator: secondProfile.user, area: district._id };
  const measured = (grams) => ({
    ...baseRequest, finalFee: 1200,
    items: [{ category: cats[1]._id, name: cats[1].name, estimatedGrams: 99999, actualGrams: grams }],
    history: [
      { status: "COLLECTED", at: new Date("2025-12-31T18:00:00Z") },
      { status: "COLLECTED", at: new Date("2026-03-01T00:00:00Z") },
    ],
  });
  const [paid, failedRequest, pending, unverified] = await Request.create([
    { ...measured(2500), status: "PAID", paymentStatus: "PAID" },
    { ...measured(1000), status: "AWAITING_PAYMENT", paymentStatus: "FAILED" },
    { ...measured(750), status: "AWAITING_PAYMENT", paymentStatus: "PENDING" },
    { ...measured(250), status: "COMPLETED", paymentStatus: "PAID" },
    { ...baseRequest, status: "APPROVED" },
    { ...baseRequest, status: "SCHEDULED" },
    { customer: second._id, status: "REQUESTED" },
  ]);
  await Payment.create([paid, failedRequest, pending, unverified].map((row) => ({
    request: row._id, customer: second._id, amount: 1200,
    reference: row === unverified ? "manual" : "pi_" + row.id,
    paidAt: new Date("2026-02-04T10:00:00Z"),
  })));
  await Recycling.create([
    { request: paid._id, customer: second._id, center, grams: 700, discardedGrams: 100 },
    { request: paid._id, customer: second._id, grams: 500, discardedGrams: 200 },
  ]);
  const report = await stats(admin);
  await t.test("1. collected categories use actual grams and historical names", () => {
    assert.deepEqual(report.categories.map((x) => [x.name, x.kg]), [["Glass", 0.5], ["Paper", 5]]);
    assert.equal(report.totals.kg, 5.5);
  });
  await t.test("2. processing excludes all unprocessed material", () => {
    assert.deepEqual(report.processing, { recycledKg: 2, nonRecycledKg: 0.5, processedKg: 2.5 });
  });
  await t.test("3. monthly collections use first actual collection in Dhaka, once per request", () => {
    assert.deepEqual(report.monthlyCollections, [
      { _id: "2025-12", count: 1, kg: 1 },
      { _id: "2026-01", count: 4, kg: 4.5 },
    ]);
  });
  await t.test("4. monthly revenue includes only matching verified settlements", () => {
    assert.deepEqual(report.monthlyRevenue, [
      { _id: "2026-01", count: 1, total: 750 },
      { _id: "2026-02", count: 1, total: 1200 },
    ]);
    assert.equal(report.payments.total, 1950);
    assert.equal(report.payments.count, 2);
  });
  await t.test("5. area snapshots and inactive legacy areas retain collection totals", () => {
    assert.deepEqual(report.areas.map((r) => [r.name, r.count, r.kg]), [
      ["Mirpur", 2, 1], ["Old district", 4, 4.5],
    ]);
  });
  await t.test("6. centers count distinct pickups and separate unassigned processing", () => {
    assert.deepEqual(report.centers.map((r) => [r.name, r.count, r.processedKg, r.recycledKg, r.nonRecycledKg]), [
      ["No center selected", 1, 0.7, 0.5, 0.2],
      [(report.centers.find((r) => r._id === center)).name, 2, 1.8, 1.5, 0.3],
    ]);
    assert.match(report.centers[1].name, /^Sample (North|West)$/);
  });
  await t.test("7. status distribution and admin counts", () => {
    assert.deepEqual(Object.fromEntries(report.statuses.map((r) => [r._id, r.count])), {
      REQUESTED: 1, APPROVED: 1, SCHEDULED: 1, AWAITING_PAYMENT: 2, PAID: 1, COMPLETED: 3,
    });
    assert.equal(report.customers, 2);
    assert.equal(report.operators, 2);
  });
  await t.test("customer and operator analytics cannot be expanded by query parameters", async () => {
    const own = await call("/api/dashboard?role=admin&customer=" + second._id, customer);
    const assigned = await call("/api/dashboard?operator=" + secondProfile.user, operator);
    assert.deepEqual(own.totals, { count: 2, kg: 1 });
    assert.deepEqual(assigned.totals, { count: 1, kg: 1 });
    assert.equal(assigned.categories.length, 2);
    assert.deepEqual(assigned.monthlyCollections, [report.monthlyCollections[0]]);
    for (const view of [own, assigned]) {
      assert.equal(view.payments.total, 750);
      for (const field of ["areas", "centers", "monthlyRevenue", "customers", "operators", "processing"])
        assert.equal(view[field], undefined);
    }

    const customerView = await stats(other);
    assert.equal(customerView.payments.total, 1200);
    const operatorView = await stats(unassigned);
    const counts = (view) => Object.fromEntries(view.statuses.map((r) => [r._id, r.count]));
    const assignedCounts = { APPROVED: 1, SCHEDULED: 1, AWAITING_PAYMENT: 2, PAID: 1, COMPLETED: 1 };
    assert.deepEqual(counts(customerView), { ...assignedCounts, REQUESTED: 1 });
    assert.deepEqual(counts(operatorView), assignedCounts);
    assert.deepEqual(operatorView.totals, { count: 4, kg: 4.5 });
    assert.deepEqual(customerView.totals, operatorView.totals);
    assert.equal(customerView.categories, undefined);
  });
  const browse = (route, token = admin) => call("/api/" + route, token);
  const number = "%23" + request._id.slice(-7);
  await t.test("request numbers, names, combined filters and scoped pickup dates", async () => {
    await users.updateOne({ _id: second._id }, { $set: { name: "Second Resident" } });
    const day = new Date(Date.parse(afterProof.scheduledAt) + 6 * 3600000).toISOString().slice(0, 10);
    const created = new Date(Date.parse(request.createdAt) + 6 * 3600000).toISOString().slice(0, 10);
    const match = await browse("requests?q=" + number + "&status=COMPLETED&paymentStatus=PAID&area=" +
      area + "&operator=" + profile.user + "&from=" + created + "&to=" + created + "&sort=finalFee");
    assert.deepEqual(match.data.map(r => r._id), [request._id]);
    assert.equal((await browse("requests?q=" + number + "&status=COMPLETED", customer)).total, 1);
    assert.equal((await browse("requests?q=" + number + "&customer=" + request.customer, other)).total, 0);
    assert.equal((await browse("requests?q=" + number + "&operator=" + profile.user, unassigned)).total, 0);
    assert.equal((await browse("requests?pickupDate=" + day + "&sort=scheduledAt", operator)).total, 1);
    assert.equal((await browse("requests?q=resident", operator)).total, 0);
    const results = await browse("requests?q=resident&status=AWAITING_PAYMENT&paymentStatus=FAILED", unassigned);
    assert.deepEqual(results.data.map(r => r._id), [failedRequest.id]);
    assert.equal(results.data[0].customerName, "Second Resident");
    assert.equal((await browse("requests?q=resident&area=" + district.id)).total, 6);
    assert.equal((await browse("requests?q=resident&area=" + area)).total, 0);
  });
  await t.test("catalog and operator filters, stable pagination and both sort directions", async () => {
    const path = "categories?active=true&sort=pricePerKg&limit=1&order=";
    const first = await browse(path + "asc");
    const secondPage = await browse(path + "asc&page=2");
    const last = await browse(path + "desc");
    assert.ok(first.total >= 2);
    assert.equal(first.total, secondPage.total);
    assert.equal(secondPage.data.length, 1);
    assert.notEqual(first.data[0]._id, secondPage.data[0]._id);
    assert.ok(first.data[0].pricePerKg < last.data[0].pricePerKg);
    assert.equal((await browse("areas?q=district&active=false&sort=name")).total, 1);
    assert.equal((await browse("centers?q=Uttara&active=true&sort=address")).total, 1);
    assert.equal((await browse("operators?q=unassigned&active=true&sort=name&areas=" + area)).total, 1);
    assert.equal((await browse("operators?q=unassigned", operator)).total, 0);
    await call("/api/operators?active=true", customer, undefined, 403);
  });
  await t.test("payment dates, transaction IDs, amounts and ownership", async () => {
    const query = "payments?q=" + number + "&from=2026-01-01&to=2026-01-01&paymentStatus=PAID&sort=paidAt";
    assert.equal((await browse(query)).data[0].reference, session.payment_intent.id);
    assert.equal((await browse(query, other)).total, 0);
    assert.equal((await browse("payments?q=" + session.payment_intent.id, customer)).total, 1);
    assert.equal((await browse("payments?paymentStatus=FAILED")).total, 1);
    assert.equal((await browse("payments?sort=amount&order=asc&limit=1")).data[0].amount, 750);
    assert.equal((await browse("payments?to=2025-12-31")).total, 0);
  });
  await t.test("processing filters, weight sorts, pagination and isolation", async () => {
    const query = "recycling?q=Glass&processingStatus=PROCESSED&center=" + center +
      "&category=" + cats[0]._id + "&limit=1";
    const result = await browse(query + "&sort=processedGrams&page=2", operator);
    assert.equal(result.total, 2);
    assert.equal(result.data[0].processedGrams, 200);
    assert.equal(result.data[0].actualGrams, 500);
    assert.equal((await browse(query + "&sort=discardedGrams")).data[0].discardedGrams, 200);
    assert.equal((await browse(query + "&sort=grams")).data[0].grams, 300);
    assert.equal((await browse(query + "&sort=actualGrams", unassigned)).total, 0);
    assert.equal((await browse("recycling?request=" + request._id, other)).total, 0);
    assert.equal(result.data[0].pickup, undefined);
  });
  await t.test("invalid browse parameters rejected and search is literal", async () => {
    for (const route of ["requests?sort=customer", "requests?limit=101", "requests?page=0",
      "requests?order=random", "requests?status=OTHER", "requests?area=bad", "requests?pickupDate=2026-02-30",
      "payments?from=2026-03-01&to=2026-02-01", "payments?paymentStatus=OTHER",
      "recycling?processingStatus=bad", "categories?active=1", "requests?q=" + "a".repeat(81)])
      await call("/api/" + route, admin, undefined, 400);
    assert.equal((await browse("requests?q=.*")).total, 0);
  });
  await call(
    "/api/operators/" + profile._id,
    admin,
    { active: false },
    200,
    "PATCH",
  );
  await call("/api/dashboard", operator, undefined, 401);
  await t.test("notification isolation, invalid signature and missing settlement", async () => {
    const notice = (await browse("notifications", customer)).data[0];
    await call("/api/notifications/" + notice._id + "/read", other, {}, 404, "PATCH");
    const parts = customer.split(".");
    parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
    await call("/api/dashboard", parts.join("."), undefined, 401);
    const forged = await Request.create({ ...measured(500), status: "PAID", paymentStatus: "PAID" });
    const route = "/api/requests/" + forged.id;
    await call(route + "/recycling", unassigned, { category: cats[1]._id, center, grams: 500 }, 409);
    await call(route + "/status", unassigned, { status: "COMPLETED" }, 409, "PATCH");
  });
  await t.test("operator details, account sync, deactivation and unused account removal", async () => {
    const route = "/api/operators/" + profile._id;
    const details = await call(route, admin);
    assert.equal(details.stats.completed, 1);
    assert.equal(details.stats.grams, 1000);
    await call(route, customer, undefined, 403, "DELETE");
    await call(route, admin, { role: "admin" }, 400, "PATCH");
    const edit = { name: "New Driver", phone: "01234567891", email: "changed@example.com", active: true };
    await call(route, admin, edit, 200, "PATCH");
    const account = await users.findOne({ email: edit.email });
    assert.equal(account.name, edit.name);
    assert.equal(account.phone, edit.phone);
    assert.equal(account.active, true);
    assert.equal((await call(route, admin, undefined, 200, "DELETE")).active, false);
    assert.equal((await users.findOne({ email: edit.email })).active, false);
    const unused = await call("/api/operators", admin, { ...staff, email: "unused@example.com" }, 201);
    await call("/api/operators/" + unused._id, admin, { active: false }, 200, "PATCH");
    await call("/api/auth/sign-in/email", null, { email: unused.email, password }, 403);
    assert.ok((await call("/api/operators/" + unused._id, admin, undefined, 200, "DELETE")).deleted);
    assert.equal(await users.findOne({ email: unused.email }), null);
    assert.equal(await mongoose.connection.db.collection("account").countDocuments({
      userId: new mongoose.Types.ObjectId(unused.user),
    }), 0);
  });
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
  await t.test("unused categories and areas delete while historical data stays readable", async () => {
    const unused = await call("/api/areas", admin, { name: "Unused district" }, 201);
    for (const route of [metalPath, "/api/areas/" + unused._id]) {
      await call(route, customer, undefined, 403, "DELETE");
      assert.ok((await call(route, admin, undefined, 200, "DELETE")).deleted);
      await call(route, admin, undefined, 404);
    }
    for (const route of [categories + "/" + cats[0]._id, "/api/areas/" + area]) {
      assert.equal((await call(route, admin, undefined, 200, "DELETE")).active, false);
      assert.equal((await call(route, admin)).active, false);
    }
    assert.equal((await read()).items[0].name, "Glass");
  });
});

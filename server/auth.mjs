import "./dns.mjs";
import mongoose from "mongoose";
import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwtVerify, createLocalJWKSet, errors } from "jose";
import { z } from "zod";
import { check, id } from "./domain.mjs";
import "./models.mjs";
const origin = z
  .url()
  .refine(
    (x) =>
      new URL(x).origin === x &&
      (process.env.NODE_ENV !== "production" || x.startsWith("https://")),
  );
export const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(5000),
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(0),
    CLIENT_ORIGIN: origin,
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: z.string().min(32),
    MONGODB_URI: z.string().min(1),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
  })
  .parse(process.env);
await mongoose.connect(env.MONGODB_URI, {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 8000,
});
const { db } = mongoose.connection;
export const users = db.collection("user");
export const oid = (x) => new mongoose.Types.ObjectId(x);
await Promise.all([
  users.createIndex({ email: 1 }, { unique: true }),
  db.collection("session").createIndex({ token: 1 }, { unique: true }),
  db
    .collection("session")
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  db
    .collection("account")
    .createIndex({ providerId: 1, accountId: 1 }, { unique: true }),
  ...Object.values(mongoose.models).map((m) => m.createIndexes()),
]);
const roleContext = new AsyncLocalStorage();
const issuer = env.BETTER_AUTH_URL;
export const auth = betterAuth({
  baseURL: issuer,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.CLIENT_ORIGIN],
  database: mongodbAdapter(db, { client: mongoose.connection.getClient() }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
  },
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  account: { accountLinking: { enabled: false } },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (["/update-user", "/sign-up/email"].includes(ctx.path) &&
          ctx.body?.image !== undefined)
        throw new APIError("BAD_REQUEST", { message: "Use the profile image uploader" });
    }),
  },
  user: {
    additionalFields: {
      phone: {
        type: "string",
        required: false,
        validator: { input: z.string().regex(/^\+?[0-9]{7,15}$/) },
      },
      role: { type: "string", input: false, defaultValue: "customer" },
      active: { type: "boolean", input: false, defaultValue: true },
    },
  },
  databaseHooks: {
    user: {
      update: {
        after: async (user) => {
          if (user.role === "operator")
            await mongoose.models.Operator.updateOne(
              { user: user.id },
              { $set: { name: user.name, phone: user.phone, email: user.email } },
            );
        },
      },
      create: {
        before: async (user) => ({
          data: { ...user, role: roleContext.getStore() ?? "customer" },
        }),
      },
    },
  },
  plugins: [
    jwt({
      jwt: {
        issuer,
        audience: issuer,
        expirationTime: "10m",
        definePayload: ({ user, session }) => ({
          sub: user.id,
          sid: session.id,
        }),
      },
    }),
  ],
});
export async function provision(role, body) {
  check(["admin", "operator"].includes(role));
  check(
    !(await users.findOne({ email: body.email.toLowerCase() })),
    409,
    "Email already registered",
  );
  const { user } = await roleContext.run(role, () =>
    auth.api.signUpEmail({ body }),
  );
  check(user.role === role, 409, "Could not provision account");
  await db.collection("session").deleteMany({ userId: oid(user.id) });
  return oid(user.id);
}
export async function authenticate(req, res, next) {
  const token = /^Bearer ([^ ]+)$/i.exec(req.get("authorization") ?? "")?.[1];
  check(token, 401, "Bearer token required");
  const keys = await auth.api.getJwks();
  let payload;
  try {
    ({ payload } = await jwtVerify(token, createLocalJWKSet(keys), {
      issuer,
      audience: issuer,
      algorithms: ["EdDSA"],
      requiredClaims: ["sub", "exp", "sid"],
    }));
  } catch (e) {
    if (e instanceof errors.JOSEError)
      check(false, 401, "Invalid or expired token");
    throw e;
  }
  check(
    id.safeParse(payload.sub).success && id.safeParse(payload.sid).success,
    401,
    "Invalid token",
  );
  const _id = oid(payload.sub);
  const session = await db.collection("session").findOne({
    _id: oid(payload.sid),
    userId: _id,
    expiresAt: { $gt: new Date() },
  });
  check(session, 401, "Session expired");
  const user = await users.findOne(
    { _id, active: true },
    { projection: { role: 1 } },
  );
  check(
    user && ["customer", "operator", "admin"].includes(user.role),
    403,
    "Access denied",
  );
  if (user.role === "operator")
    check(
      await mongoose.models.Operator.exists({ user: _id, active: true }),
      403,
      "Inactive operator",
    );
  req.actor = user;
  next();
}
export const allow =
  (...roles) =>
  (req, res, next) => {
    check(roles.includes(req.actor.role), 403, "Access denied");
    next();
  };
export function scope({ _id, role }) {
  return role === "admin" ? {} : { [role]: _id };
}

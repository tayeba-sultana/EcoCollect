import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { toNodeHandler } from "better-auth/node";
import { z } from "zod";
import { auth, env } from "./auth.mjs";
import { api } from "./api.mjs";
import { webhook } from "./stripe.mjs";
const app = express();
app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.use(helmet(), cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
app.get("/health", async (req, res) => {
  try {
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 2500 });
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  webhook,
);
app.use(
  "/api",
  rateLimit({
    windowMs: 60000,
    limit: 240,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
);
app.all("/api/auth/*path", toNodeHandler(auth));
app.use("/api", express.json({ limit: "32kb" }), api);
app.use((req, res) => res.status(404).json({ error: "Not found" }));
function stripeLogValue(value, pattern) {
  return typeof value === "string" && value.length <= 128 && pattern.test(value)
    ? value
    : undefined;
}
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof z.ZodError)
    return res.status(400).json({
      error: "Validation failed",
      issues: err.issues.map(({ path, message }) => ({ path, message })),
    });
  if (err.type?.startsWith?.("Stripe")) {
    console.error("Stripe request failed", {
      type: stripeLogValue(err.type, /^[A-Za-z0-9_.-]+$/),
      code: stripeLogValue(err.code, /^[A-Za-z0-9_.-]+$/),
      param: stripeLogValue(err.param, /^[A-Za-z0-9_.[\]-]+$/),
      httpStatus: Number.isInteger(err.statusCode) ? err.statusCode : undefined,
      requestId: stripeLogValue(err.requestId, /^[A-Za-z0-9_.-]+$/),
    });
    return res
      .status(502)
      .json({
        error:
          "Stripe test checkout failed. Check the amount and sandbox configuration.",
      });
  }
  if (err.http) return res.status(err.http).json({ error: err.message });
  if (err.code === 11000 || err.name === "VersionError")
    return res.status(409).json({ error: "Duplicate or conflicting record" });
  if (err.type === "entity.too.large")
    return res.status(413).json({ error: "Body too large" });
  if ((err.status >= 400 && err.status < 500) || err.name === "APIError")
    return res.status(400).json({ error: "Invalid request" });
  console.error("Request failed", err.name, err.code);
  res.status(500).json({ error: "Internal server error" });
});
if (import.meta.main && !process.env.VERCEL)
  app.listen(env.PORT, () => console.log("EcoCollect listening on", env.PORT));
export default app;

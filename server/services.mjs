import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { v2 as cloud } from "cloudinary";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import mongoose from "mongoose";
import { allow, users } from "./auth.mjs";
import {
  Category,
  Request,
  Recycling,
  Area,
  Operator,
  WasteUpload,
} from "./models.mjs";
import { check, id } from "./domain.mjs";
import { resolvePaymentStatus } from "./payment-status.mjs";
export const publicApi = Router();
publicApi.get("/public", async (req, res) => {
  const [categories, areas, completed, weights] = await Promise.all([
    Category.find(
      { active: true },
      "name pricePerKg description examples image",
    ).sort({ name: 1 }),
    Area.find({ active: true }, "name").sort({ name: 1 }),
    Request.countDocuments({ status: "COMPLETED" }),
    Recycling.aggregate([{ $group: { _id: null, grams: { $sum: "$grams" } } }]),
  ]);
  res.json({ categories, areas, completed, grams: weights[0]?.grams ?? 0 });
});
publicApi.post(
  "/chat",
  rateLimit({ windowMs: 60000, limit: 8 }),
  async (req, res) => {
    const key = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL;
    check(key && model, 503, "Recycling assistant is not configured");
    const contents = z
      .array(
        z.strictObject({
          role: z.enum(["user", "model"]),
          text: z.string().trim().min(1).max(1600),
        }),
      )
      .min(1)
      .max(9)
      .parse(req.body.messages)
      .map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
    const reply = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent",
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents,
          systemInstruction: {
            parts: [
              {
                text: "Only give short general recycling and sorting guidance. No account access. Refuse all questions about payments, user data, requests, prices and personal information. Never claim to perform actions. Refer users to their dashboard. Use plain text.",
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(18000),
      },
    ).catch(() => null);
    check(
      reply?.ok,
      502,
      "Gemini is unavailable. Check the configured model, key and quota.",
    );
    const text = (await reply.json()).candidates?.[0]?.content?.parts
      ?.filter((x) => !x.thought)
      .map((x) => x.text)
      .join("");
    check(text, 502, "No answer available. Try another recycling question.");
    res.json({ text: text.slice(0, 1600) });
  },
);
function singleImage(fields) {
  const upload = multer({
    limits: { fileSize: 3000000, files: 1, fields, fieldSize: 16384 },
  }).single("image");
  return (req, res, next) =>
    upload(req, res, (err) =>
      err
        ? res.status(400).json({ error: "Choose one image up to 3 MB" })
        : next(),
    );
}
const imageOnly = singleImage(0);
export const categoryForm = singleImage(1);
export async function hostImage(file) {
  const {
    CLOUDINARY_CLOUD_NAME: cloud_name,
    CLOUDINARY_API_KEY: api_key,
    CLOUDINARY_API_SECRET: api_secret,
  } = process.env;
  check(
    cloud_name && api_key && api_secret,
    503,
    "Cloudinary uploads are not configured",
  );
  check(
    file && ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype),
    400,
    "Choose JPEG, PNG or WebP",
  );
  const img = sharp(file.buffer, { limitInputPixels: 20000000 });
  const meta = await img.metadata().catch(() => null);
  check(meta && "image/" + meta.format === file.mimetype, 400, "Invalid image");
  const buffer = await img
    .rotate()
    .resize({ width: 1400, withoutEnlargement: true })
    .jpeg()
    .toBuffer()
    .catch(() => null);
  check(buffer, 400, "Invalid image");
  const result = await new Promise((resolve, reject) =>
    cloud.uploader
      .upload_stream(
        { cloud_name, api_key, api_secret, folder: "ecocollect" },
        (err, data) => (err ? reject(err) : resolve(data)),
      )
      .end(buffer),
  ).catch(() => null);
  check(
    result?.secure_url?.startsWith("https://"),
    502,
    "Cloudinary upload failed",
  );
  return result.secure_url;
}
export const uploads = Router();
uploads.post(
  "/profile/image",
  allow("operator", "customer"),
  imageOnly,
  async (req, res) => {
    const image = await hostImage(req.file);
    const { _id, role } = req.actor;
    await mongoose.connection.transaction(async (session) => {
      const account = await users.findOneAndUpdate(
        { _id, role, active: true },
        { $set: { image, updatedAt: new Date() } },
        { session, returnDocument: "after" },
      );
      check(account, 403, "Inactive account");
      if (role === "operator") {
        const updated = await Operator.updateOne(
          { user: _id, active: true },
          { $set: { image, name: account.name, phone: account.phone } },
          { session },
        );
        check(updated.matchedCount, 403, "Inactive operator");
      }
    });
    res.json({ image });
  },
);
uploads.post(
  "/categories/:id/waste-image",
  allow("customer"),
  imageOnly,
  async (req, res) => {
    const category = id.parse(req.params.id);
    check(
      await Category.exists({ _id: category, active: true }),
      404,
      "Category unavailable",
    );
    const upload = await WasteUpload.create({
      category,
      customer: req.actor._id,
      image: await hostImage(req.file),
      expiresAt: new Date(Date.now() + 3600000),
    });
    res.status(201).json({ uploadId: upload.id });
  },
);
uploads.post(
  "/requests/:id/proof",
  allow("operator"),
  imageOnly,
  async (req, res) => {
    const r = await Request.findOne({
      _id: id.parse(req.params.id),
      operator: req.actor._id,
      status: { $in: ["SCHEDULED", "COLLECTED"] },
    });
    check(r, 404, "No assigned collection available");
    r.proof = await hostImage(req.file);
    await resolvePaymentStatus(r);
    await r.save();
    res.json({ proof: r.proof });
  },
);

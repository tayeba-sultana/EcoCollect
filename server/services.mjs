import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { model } from "./local-chat.mjs";
import { retrieve, inScope } from "./semantic-guide.mjs";
import { casualReply, scopeReply } from "./conversation.mjs";
import { answer, parseChat, prepare } from "./waste-guide.mjs";
import { v2 as cloud } from "cloudinary";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import mongoose from "mongoose";
import { allow, scope, users } from "./auth.mjs";
import { processed } from "./domain.mjs";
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
  rateLimit({ windowMs: 60000, limit: 8, message: { error: "Chat limit reached. Try again in a minute." } }),
  async (req, res) => {
    const messages = parseChat(req.body);
    const reply = casualReply(messages.at(-1).text);
    if (reply) return res.json({ text: reply, mode: "conversation" });
    const categories = await Category.find({ active: true }, "name examples -_id")
      .sort({ name: 1 }).limit(100).maxTimeMS(3000).lean();
    if (!inScope(messages, categories))
      return res.json({ text: scopeReply, mode: "conversation" });
    if (model.mode === "semantic") {
      const { text } = await retrieve(messages, categories, model);
      return res.json({ text, mode: model.mode });
    }
    const input = prepare(messages, categories);
    const generated = await model.infer(input.prompt);
    res.json({ text: answer(generated, input), mode: model.mode });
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
export async function hostImage(file, privatePhoto = false) {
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
        { cloud_name, api_key, api_secret, folder: "ecocollect",
          ...(privatePhoto && { type: "authenticated" }) },
        (err, data) => (err ? reject(err) : resolve(data)),
      )
      .end(buffer),
  ).catch(() => null);
  check(
    result?.secure_url?.startsWith("https://"),
    502,
    "Cloudinary upload failed",
  );
  if (!privatePhoto) return result.secure_url;
  check(result.public_id && result.type === "authenticated", 502, "Private upload failed");
  return "authenticated:" + result.public_id;
}
export function requestView(doc) {
  const r = doc.toObject ? doc.toObject() : doc;
  const path = "/requests/" + r._id + "/photos/";
  if (r.proof) r.proof = path + "proof?v=" + r.__v;
  for (const line of r.items) {
    if (line.image) line.image = path + line.category;
    line.processingStatus = processed(line) ? "PROCESSED" : "PENDING";
  }
  return r;
}
export const uploads = Router();
uploads.get("/requests/:id/photos/:key", allow("admin", "operator", "customer"), async (req, res) => {
  const r = await Request.findOne({ _id: id.parse(req.params.id), ...scope(req.actor) }).lean();
  const key = req.params.key;
  const photo = key === "proof" ? r?.proof : r?.items.find(x => String(x.category) === key)?.image;
  check(photo, 404, "Photo unavailable");
  const cloud_name = process.env.CLOUDINARY_CLOUD_NAME;
  const secure = photo.startsWith("authenticated:");
  const url = secure ? cloud.url(photo.slice(14), {
    cloud_name, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET,
    type: "authenticated", secure: true, sign_url: true, format: "jpg",
  }) : photo;
  // Legacy assets stay untouched. Never follow redirects or return their URLs.
  check(url.startsWith("https://res.cloudinary.com/" + cloud_name + "/image/" +
    (secure ? "authenticated/" : "upload/")), 404, "Photo unavailable");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) }).catch(() => null);
  check(response?.ok && response.headers.get("content-type") === "image/jpeg", 502, "Photo unavailable");
  res.type("image/jpeg").send(Buffer.from(await response.arrayBuffer()));
});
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
      image: await hostImage(req.file, true),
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
    r.proof = await hostImage(req.file, true);
    await resolvePaymentStatus(r);
    await r.save();
    res.json({ proof: requestView(r).proof });
  },
);

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { v2 as cloud } from "cloudinary";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import { allow } from "./auth.mjs";
import { Category, Request, Recycling, Area } from "./models.mjs";
import { check, id } from "./domain.mjs";
import { resolvePaymentStatus } from "./payment-status.mjs";
export const publicApi = Router();
publicApi.get("/public", async (req, res) => {
  const [categories, areas, completed, weights] = await Promise.all([
    Category.find({ active: true }, "name pricePerKg").sort({ name: 1 }),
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
const upload = multer({
  limits: { fileSize: 3000000, files: 1, fields: 0 },
}).single("image");
export const proof = Router();
proof.post(
  "/requests/:id/proof",
  allow("operator"),
  (req, res, next) =>
    upload(req, res, (e) =>
      e
        ? res.status(400).json({ error: "Choose one image up to 3 MB" })
        : next(),
    ),
  async (req, res) => {
    const r = await Request.findOne({
      _id: id.parse(req.params.id),
      operator: req.actor._id,
      status: { $in: ["SCHEDULED", "COLLECTED"] },
    });
    check(r, 404, "No assigned collection available");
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
      req.file &&
        ["image/jpeg", "image/png", "image/webp"].includes(req.file.mimetype),
      400,
      "Choose JPEG, PNG or WebP",
    );
    const img = sharp(req.file.buffer, { limitInputPixels: 20000000 });
    const meta = await img.metadata().catch(() => null);
    check(
      meta && "image/" + meta.format === req.file.mimetype,
      400,
      "Invalid image",
    );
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
    check(result?.secure_url, 502, "Cloudinary upload failed");
    r.proof = result.secure_url;
    await resolvePaymentStatus(r);
    await r.save();
    res.json({ proof: r.proof });
  },
);

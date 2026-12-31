import mongoose from "mongoose";
import { z } from "zod";
import { provision, users } from "./auth.mjs";
import { Category, Area, Center } from "./models.mjs";
async function sample(Model, rows) {
  for (const row of rows)
    await Model.updateOne(
      { name: row.name },
      { $setOnInsert: row },
      { upsert: true },
    );
}
try {
  if (process.argv[2] === "admin") {
    const email = z.email().parse(process.env.ADMIN_EMAIL).toLowerCase();
    const password = z
      .string()
      .min(16)
      .max(128)
      .parse(process.env.ADMIN_PASSWORD);
    const existing = await users.findOne({ email });
    if (existing && existing.role !== "admin")
      throw new Error(
        "Email already in use. Existing accounts cannot be promoted.",
      );
    if (!existing)
      await provision("admin", { name: "EcoCollect Admin", email, password });
    console.log("Admin account ready");
  } else {
    await sample(Category, [
      { name: "Paper", pricePerKg: 500 },
      { name: "Plastic", pricePerKg: 800 },
      { name: "Glass", pricePerKg: 1000 },
    ]);
    await sample(Area, [
      { name: "Dhanmondi" },
      { name: "Mirpur" },
      { name: "Uttara" },
    ]);
    await sample(Center, [
      { name: "Sample North", address: "Sector 7, Uttara" },
      { name: "Sample West", address: "Section 10, Mirpur" },
    ]);
    console.log("Sample catalog ready");
  }
} finally {
  await mongoose.disconnect();
}

import "./dns.mjs";
import mongoose from "mongoose";
import { backfill } from "./payment-status.mjs";

const mode = process.argv[2] ?? "--dry-run";
if (!["--dry-run", "--apply"].includes(mode) || process.argv.length > 3)
  throw new Error("Use --dry-run or --apply");
try {
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  console.log(mode, await backfill(mode === "--apply"));
} finally {
  await mongoose.disconnect();
}

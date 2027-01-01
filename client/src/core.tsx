"use client";
import useSWR from "swr";
import { toast } from "sonner";
import Link from "next/link";
import { useState, type ReactNode } from "react";
export interface User {
  id: string;
  role: "admin" | "customer" | "operator";
  name: string;
  phone?: string;
  mustChangePassword?: boolean;
  image?: string;
  email: string;
}
export type Row = {
  phone?: string;
  method?: string;
  coverage?: Row[];
  stats?: { assigned: number; completed: number; grams: number };
  description?: string;
  examples?: string[];
  image?: string;
  _id: string;
  name: string;
  active: boolean;
  pricePerKg: number;
  user: string;
  areas: string[];
  email: string;
  createdAt: string;
  message: string;
  request: string;
  read: boolean;
  amount: number;
  reference: string;
  customerName?: string;
  paidAt?: string;
  processingStatus: string;
  processedGrams: number;
  actualGrams?: number;
  categoryName: string;
  grams: number;
  discardedGrams: number;
};
export interface Pickup extends Row {
  areaName?: string;
  operatorName?: string;
  preferredDate?: string;
  timeSlot?: string;
  instructions?: string;
  collectedAt?: string;
  collectionNotes?: string;
  address: string;
  area: string;
  operator: string;
  status: string;
  paymentStatus: "UNPAID" | "PENDING" | "PAID" | "FAILED";
  scheduledAt: string;
  reason: string;
  proof: string;
  estimatedFee: number;
  finalFee: number;
  items: {
    processingStatus: "PENDING" | "PROCESSED";
    description?: string;
    image?: string;
    name: string;
    category: string;
    estimatedGrams: number;
    actualGrams: number;
    pricePerKg: number;
    recycledGrams: number;
    discardedGrams: number;
  }[];
  history: { status: string; at: string }[];
}
export type Page<T> = { data: T[]; total: number; page: number; limit: number };
export type Catalog = {
  categories: Row[];
  areas: Row[];
  completed: number;
  grams: number;
};
export const money = (n: number) => "৳" + (n / 100).toFixed(2);
export const date = (s: string) =>
  new Date(s).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
export const title = (s: string) =>
  s
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (x) => x.toUpperCase());
export const home = (u: User) =>
  u.role === "customer" ? "/dashboard" : "/" + u.role + "/dashboard";
export const root = (u: User) =>
  u.role === "customer" ? "/dashboard" : "/" + u.role;
let token: Promise<{ token: string }> | undefined,
  until = 0;
export function clear() {
  token = undefined;
}
export async function api<T = unknown>(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
  retry = true,
): Promise<T> {
  const headers = new Headers();
  if (!path.startsWith("/auth/") && !["/public", "/chat"].includes(path)) {
    if (!token || Date.now() > until) {
      until = Date.now() + 510000;
      token = api<{ token: string }>("/auth/token").catch((e) => {
        clear();
        throw e;
      });
    }
    headers.set("Authorization", "Bearer " + (await token).token);
  }
  if (!(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const res = await fetch("/api" + path, {
    credentials: "include",
    cache: "no-store",
    headers,
    method,
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  if (res.status === 401 && retry && headers.has("Authorization")) {
    clear();
    return api<T>(path, body, method, false);
  }
  if (res.ok && res.headers.get("content-type")?.startsWith("image/jpeg"))
    return (await res.blob()) as T;
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(
      data?.issues?.[0]?.message ||
        data?.error ||
        data?.message ||
        (res.status === 429
          ? "Too many requests. Please wait."
          : "Service unavailable. Please retry."),
    );
  return data;
}
export function useSession() {
  return useSWR(
    "/auth/get-session",
    () => api<{ user: User } | null>("/auth/get-session"),
    { shouldRetryOnError: false },
  );
}
export function useData<T>(path: string | null, interval = 0) {
  const { data } = useSession();
  return useSWR(path ? [path, data?.user.id] : null, ([p]) => api<T>(p), {
    refreshInterval: interval,
    shouldRetryOnError: false,
  });
}
export function useAction() {
  const [busy, set] = useState(false);
  async function run(fn: () => Promise<unknown>, msg = "Saved") {
    if (busy) return;
    set(true);
    try {
      await fn();
      if (msg) toast.success(msg);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Please try again");
    } finally {
      set(false);
    }
  }
  return { busy, run };
}
export function State({ error, empty }: { error?: Error; empty?: string }) {
  return error || empty ? (
    <div className="panel text-center" role="status">
      {error?.message || empty}
    </div>
  ) : (
    <div aria-label="Loading" className="skeleton h-40 w-full" />
  );
}
export function Notice({
  code,
  children,
}: {
  code: string;
  children: ReactNode;
}) {
  return (
    <main className="wrap py-32 text-center">
      <h1>{code}</h1>
      <p>{children}</p>
      <Link className="action" href={code === "401" ? "/login" : "/"}>
        {code === "401" ? "Sign in" : "Back home"}
      </Link>
    </main>
  );
}
export function Pager({
  page,
  total,
  limit,
  on,
}: {
  page: number;
  total: number;
  limit: number;
  on: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap gap-3 items-center justify-end my-5">
      <button
        disabled={page <= 1}
        className="secondary"
        onClick={() => on(page - 1)}
      >
        Previous
      </button>
      {page} / {Math.max(1, Math.ceil(total / limit))}
      <button
        disabled={page * limit >= total}
        className="secondary"
        onClick={() => on(page + 1)}
      >
        Next
      </button>
    </div>
  );
}

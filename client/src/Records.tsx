"use client";
import { useState } from "react";
import { PhotoField, type Photo, usePhotoCleanup } from "./Photo";
import Link from "next/link";
import {
  type Page,
  type Pickup,
  type Row,
  api,
  State,
  useData,
  useSession,
  useAction,
  root,
  title,
  date,
  money,
  Pager,
  type Catalog,
} from "./core";
const stages = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
];
export function Records({
  kind,
  recent = false,
  request,
}: {
  kind: string;
  recent?: boolean;
  request?: string;
}) {
  const user = useSession().data!.user,
    base = root(user),
    manage = ["categories", "areas", "operators", "centers"].includes(kind);
  const [page, go] = useState(1),
    [q, search] = useState(""),
    [filter, choose] = useState(""),
    [payment, setPayment] = useState(""),
    [sort, order] = useState("createdAt:desc"),
    [editing, edit] = useState<Row | null>();
  const { busy, run } = useAction();
  const [field, direction] = sort.split(":");
  const params = new URLSearchParams({
    page: String(page),
    limit: recent ? "5" : "10",
    sort: field,
    order: direction,
  });
  if (q.trim()) params.set("q", q.trim());
  if (filter) params.set(manage ? "active" : "status", filter);
  if (payment) params.set("paymentStatus", payment);
  if (request) params.set("request", request);
  const { data, error, mutate } = useData<Page<Pickup>>(
    "/" + kind + "?" + params.toString(),
    kind === "notifications" ? 20000 : 0,
  );
  const refresh = async () => {
    edit(undefined);
    await mutate();
  };
  const requests = kind === "requests",
    operator = kind === "operators";
  return (
    <section className="panel stack">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{recent ? "Recent requests" : title(kind)}</h2>
        {recent ? (
          <Link href={base + "/requests"} className="accent font-bold">
            View all →
          </Link>
        ) : manage ? (
          <button className="action" onClick={() => edit(null)}>
            Add{" "}
            {operator
              ? "operator"
              : kind === "categories"
                ? "category"
                : kind.slice(0, -1)}
          </button>
        ) : requests && user.role === "customer" ? (
          <Link href="/dashboard/request-pickup" className="action">
            New pickup
          </Link>
        ) : null}
      </div>
      {editing !== undefined && (
        <Editor
          key={editing?._id || "new"}
          row={editing}
          kind={kind}
          close={() => edit(undefined)}
          refresh={refresh}
        />
      )}
      {!recent && !request && (
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            aria-label="Search"
            placeholder={
              requests
                ? "Address or material"
                : kind === "payments"
                  ? "Reference"
                  : "Search"
            }
            type="search"
            maxLength={80}
            value={q}
            onChange={(e) => {
              search(e.target.value);
              go(1);
            }}
          />
          {(manage || requests) && (
            <select
              aria-label="Filter"
              value={filter}
              onChange={(e) => {
                choose(e.target.value);
                go(1);
              }}
            >
              <option value="">All statuses</option>
              {manage ? (
                <>
                  <option value="true">Active</option>
                  <option value="false">Inactive</option>
                </>
              ) : (
                stages.map((x) => (
                  <option value={x} key={x}>
                    {title(x)}
                  </option>
                ))
              )}
            </select>
          )}
          {requests && user.role === "admin" && (
            <select
              aria-label="Payment status"
              value={payment}
              onChange={(e) => {
                setPayment(e.target.value);
                go(1);
              }}
            >
              <option value="">All payment statuses</option>
              {["UNPAID", "PENDING", "PAID", "FAILED"].map((value) => (
                <option key={value} value={value}>
                  {title(value)}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Sort"
            value={sort}
            onChange={(e) => {
              order(e.target.value);
              go(1);
            }}
          >
            <option value="createdAt:desc">Newest first</option>
            <option value="createdAt:asc">Oldest first</option>
            {requests && (
              <option value="estimatedFee:desc">Highest estimate</option>
            )}
            {manage && <option value="name:asc">Name A–Z</option>}
          </select>
        </div>
      )}
      {!data || !data.data.length ? (
        <State
          error={error}
          empty={data ? "No matching records yet." : undefined}
        />
      ) : (
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                {(requests
                  ? ["Pickup", "Request status", "Payment status", "Fee", ""]
                  : manage
                    ? ["Name", "Details", "Status", ""]
                    : kind === "notifications"
                      ? ["Notice", "Received", ""]
                      : kind === "payments"
                        ? ["Reference", "Amount", "Date", ""]
                        : ["Material", "Recycled", "Discarded", "Date", ""]
                ).map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.data.map((r) => {
                const link = (
                  <Link
                    className="accent font-bold"
                    href={base + "/requests/" + (requests ? r._id : r.request)}
                  >
                    View →
                  </Link>
                );
                return (
                  <tr key={r._id}>
                    {requests ? (
                      <>
                        <td>
                          {r.items.map((x) => x.name).join(", ")}
                          <br />
                          <small>{date(r.createdAt)}</small>
                        </td>
                        <td>
                          <span className="badgeEco">{title(r.status)}</span>
                        </td>
                        <td>
                          <span className="badgeEco">
                            {title(r.paymentStatus)}
                          </span>
                        </td>
                        <td>
                          {money(r.finalFee ?? r.estimatedFee)}
                          {r.finalFee == null ? " est." : ""}
                        </td>
                        <td>{link}</td>
                      </>
                    ) : manage ? (
                      <>
                        <td>{r.name}</td>
                        <td>
                          {operator
                            ? r.email
                            : kind === "categories"
                              ? money(r.pricePerKg) + "/kg"
                              : r.address || date(r.createdAt)}
                        </td>
                        <td>{r.active ? "Active" : "Inactive"}</td>
                        <td>
                          <button className="secondary" onClick={() => edit(r)}>
                            Edit
                          </button>{" "}
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              if (
                                confirm(
                                  (r.active ? "Deactivate " : "Restore ") +
                                    r.name +
                                    "?",
                                )
                              )
                                run(async () => {
                                  await api(
                                    "/" + kind + "/" + r._id,
                                    r.active ? undefined : { active: true },
                                    r.active ? "DELETE" : "PATCH",
                                  );
                                  await refresh();
                                });
                            }}
                          >
                            {r.active ? "Deactivate" : "Restore"}
                          </button>
                        </td>
                      </>
                    ) : kind === "notifications" ? (
                      <>
                        <td>{title(r.message)}</td>
                        <td>{date(r.createdAt)}</td>
                        <td>
                          {!r.read && (
                            <button
                              className="secondary mr-2"
                              onClick={() =>
                                run(async () => {
                                  await api(
                                    "/notifications/" + r._id + "/read",
                                    {},
                                    "PATCH",
                                  );
                                  await mutate();
                                })
                              }
                            >
                              Mark read
                            </button>
                          )}
                          {link}
                        </td>
                      </>
                    ) : kind === "payments" ? (
                      <>
                        <td>{r.reference}</td>
                        <td>{money(r.amount)}</td>
                        <td>{date(r.createdAt)}</td>
                        <td>{link}</td>
                      </>
                    ) : (
                      <>
                        <td>{r.categoryName}</td>
                        <td>{r.grams} g</td>
                        <td>{r.discardedGrams ?? 0} g</td>
                        <td>{date(r.createdAt)}</td>
                        <td>{link}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && !recent && data.total > data.limit && (
        <Pager {...data} on={go} />
      )}
      {kind === "recycling" && !request && user.role === "operator" && (
        <Link className="accent font-bold" href="/operator/requests">
          Open a paid request to record processing →
        </Link>
      )}
    </section>
  );
}
function Editor({
  kind,
  row,
  close,
  refresh,
}: {
  kind: string;
  row: Row | null;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const operator = kind === "operators",
    catalog = useData<Catalog>(operator ? "/public" : null),
    { busy, run } = useAction();
  const [photo, change] = useState<Photo>();
  usePhotoCleanup(photo);
  return (
    <form
      className="soft rounded-xl p-5 stack"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const input: Record<string, unknown> = Object.fromEntries(fd);
        if (operator) input.areas = fd.getAll("areas");
        const form = new FormData();
        if (kind === "categories") {
          input.pricePerKg = Math.round(Number(input.pricePerKg) * 100);
          input.active = input.active === "true";
          input.examples = String(input.examples)
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
          form.set("data", JSON.stringify(input));
          if (photo) form.set("image", photo.file);
        }
        run(async () => {
          await api(
            "/" + kind + (row ? "/" + row._id : ""),
            kind === "categories" ? form : input,
            row ? "PATCH" : "POST",
          );
          await refresh();
        });
      }}
    >
      {(!row || !operator) && (
        <label>
          Name
          <input
            defaultValue={row?.name}
            name="name"
            required
            minLength={2}
            maxLength={100}
          />
        </label>
      )}
      {kind === "categories" && (
        <fieldset disabled={busy} className="stack">
          <label>
            Description
            <textarea
              name="description"
              required
              maxLength={1000}
              defaultValue={row?.description}
            />
          </label>
          <label>
            Accepted waste examples (one per line or comma-separated)
            <textarea
              name="examples"
              required
              defaultValue={row?.examples?.join("\n")}
            />
          </label>
          <PhotoField
            label={row?.image ? "Replace category image" : "Category image"}
            current={row?.image}
            required={!row}
            photo={photo}
            change={change}
          />
          <small>
            Use a photo of the material without people, faces or silhouettes.
          </small>
          <label>
            Status
            <select name="active" defaultValue={String(row?.active ?? true)}>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </label>
          <label>
            BDT per kg
            <input
              name="pricePerKg"
              type="number"
              required
              min=".01"
              step=".01"
              defaultValue={row ? row.pricePerKg / 100 : undefined}
            />
          </label>
        </fieldset>
      )}
      {kind === "centers" && (
        <label>
          Address
          <input
            name="address"
            required
            minLength={3}
            defaultValue={(row as Pickup)?.address}
          />
        </label>
      )}
      {operator && (
        <>
          {!row && (
            <>
              <label>
                Email
                <input required type="email" name="email" />
              </label>
              <label>
                Initial password
                <input
                  required
                  name="password"
                  type="password"
                  minLength={12}
                  maxLength={128}
                />
              </label>
            </>
          )}
          <strong>Assigned service areas</strong>
          {catalog.data ? (
            catalog.data.areas.map((x) => (
              <label className="flex! items-center" key={x._id}>
                <input
                  type="checkbox"
                  defaultChecked={row?.areas.includes(x._id)}
                  name="areas"
                  value={x._id}
                />
                {x.name}
              </label>
            ))
          ) : (
            <State error={catalog.error} />
          )}
        </>
      )}
      <div>
        <button disabled={busy} className="action">
          {busy ? "Saving…" : "Save"}
        </button>{" "}
        <button className="secondary" type="button" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

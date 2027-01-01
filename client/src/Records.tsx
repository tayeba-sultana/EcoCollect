"use client";
import { useState } from "react";
import { RecordFilters } from "./RecordFilters";
import { PhotoField, type Photo, usePhotoCleanup } from "./Photo";
import Link from "next/link";
import Image from "next/image";
import { toast } from "sonner";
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
  assigned,
}: {
  kind: string;
  recent?: boolean;
  request?: string;
  assigned?: string;
}) {
  const user = useSession().data!.user,
    base = root(user),
    manage = ["categories", "areas", "operators", "centers"].includes(kind);
  const [page, go] = useState(1),
    [filters, setFilters] = useState<Record<string, string>>({}),
    [details, inspect] = useState(""),
    [editing, edit] = useState<Row | null>();
  const { busy, run } = useAction();
  const params = new URLSearchParams({
    page: String(page),
    limit: recent ? "5" : "10",
    sort: kind === "payments" ? "paidAt" : "createdAt",
  });
  for (const [key, value] of Object.entries(filters))
    if (value.trim()) params.set(key, value.trim());
  if (request) params.set("request", request);
  if (assigned) params.set("operator", assigned);
  const { data, error, mutate } = useData<Page<Pickup>>(
    "/" + kind + "?" + params.toString(),
    kind === "notifications" ? 20000 : 0,
  );
  const refresh = async () => {
    edit(undefined);
    inspect("");
    await mutate();
  };
  const requests = kind === "requests",
    operator = kind === "operators",
    customers = kind === "customers";
  return (
    <section className="panel stack">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>
          {recent
            ? "Recent requests"
            : assigned
              ? "Assigned requests"
              : title(kind)}
        </h2>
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
      {details && (
        <ManagementDetails
          key={details}
          kind={kind}
          id={details}
          close={() => inspect("")}
        />
      )}
      {!recent && !request && !assigned && (
        <RecordFilters
          kind={kind}
          role={user.role}
          stages={stages}
          values={filters}
          update={(next) => {
            setFilters(next);
            go(1);
          }}
        />
      )}
      {data && !recent && (
        <small aria-live="polite">{data.total} matching records</small>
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
                    : customers
                      ? ["Name", "Email", "Registered", "Status", ""]
                    : kind === "notifications"
                      ? ["Notice", "Received", ""]
                      : kind === "payments"
                        ? [
                            "Transaction / request",
                            "Method",
                            "Status",
                            "Amount",
                            "Payment date",
                            "",
                          ]
                        : [
                            "Material",
                            "Processing",
                            "Actual",
                            "Processed",
                            "Recycled",
                            "Non-recycled",
                            "Date",
                            "",
                          ]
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
                    {kind === "payments" ? "View Details" : "View →"}
                  </Link>
                );
                return (
                  <tr key={r._id}>
                    {requests ? (
                      <>
                        <td>
                          #{r._id.slice(-7)} {r.customerName}
                          <br />
                          {r.items.map((x) => x.name).join(", ")}
                          <br />
                          <small>{date(r.createdAt)}</small>
                          {r.scheduledAt && (
                            <small className="block">
                              Pickup {date(r.scheduledAt)}
                            </small>
                          )}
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
                          <button
                            className="secondary"
                            onClick={() => {
                              edit(undefined);
                              inspect(r._id);
                            }}
                          >
                            Details
                          </button>{" "}
                          <button
                            className="secondary"
                            onClick={() => {
                              inspect("");
                              edit(r);
                            }}
                          >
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
                                    { active: !r.active },
                                    "PATCH",
                                  );
                                  await refresh();
                                });
                            }}
                          >
                            {r.active ? "Deactivate" : "Restore"}
                          </button>
                          {kind !== "centers" && (
                            <>
                              {" "}
                              <button
                                className="secondary"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    confirm(
                                      "Delete " +
                                        r.name +
                                        " permanently if unused? Linked records will be deactivated instead.",
                                    )
                                  )
                                    run(async () => {
                                      const result = await api<{
                                        deleted?: boolean;
                                      }>(
                                        "/" + kind + "/" + r._id,
                                        undefined,
                                        "DELETE",
                                      );
                                      await refresh();
                                      toast.success(
                                        result.deleted
                                          ? "Deleted"
                                          : "Linked record deactivated",
                                      );
                                    }, "");
                                }}
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </td>
                      </>
                    ) : customers ? (
                      <>
                        <td>{r.name}</td>
                        <td className="break-all">{r.email}</td>
                        <td>{date(r.createdAt)}</td>
                        <td>{r.active === false ? "Inactive" : "Active"}</td>
                        <td>
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              const active = r.active === false;
                              if (
                                confirm(
                                  (active ? "Activate " : "Deactivate ") +
                                    (r.name || "this customer") +
                                    "?",
                                )
                              )
                                run(async () => {
                                  await api(
                                    "/customers/" + r._id,
                                    { active: !active },
                                    "PATCH",
                                  );
                                  await refresh();
                                }, active ? "Customer activated" : "Customer deactivated");
                            }}
                          >
                            {r.active === false ? "Activate" : "Deactivate"}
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
                        <td>
                          {r.reference}
                          <br />#{r.request.slice(-7)}
                        </td>
                        <td>
                          {r.method ??
                            (r.reference?.startsWith("pi_")
                              ? "Stripe"
                              : "Not recorded")}
                        </td>
                        <td>{title(r.paymentStatus)}</td>
                        <td>{money(r.amount)}</td>
                        <td>{date(r.paidAt ?? r.createdAt)}</td>
                        <td>{link}</td>
                      </>
                    ) : (
                      <>
                        <td>{r.categoryName}</td>
                        <td>{r.processingStatus}</td>
                        <td>
                          {r.actualGrams == null ? "—" : r.actualGrams + " g"}
                        </td>
                        <td>{r.processedGrams} g</td>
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
      {data && !recent && (page > 1 || data.total > data.limit) && (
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
function ManagementDetails({
  kind,
  id,
  close,
}: {
  kind: string;
  id: string;
  close: () => void;
}) {
  const { data: row, error } = useData<Pickup>("/" + kind + "/" + id);
  return (
    <div className="soft stack p-4 rounded-xl min-w-0">
      <button className="secondary justify-self-start" onClick={close}>
        Close details
      </button>
      {!row ? (
        <State error={error} />
      ) : (
        <>
          <h3>
            {row.name} · {row.active ? "Active" : "Inactive"}
          </h3>
          <p>Created {date(row.createdAt)}</p>
          {row.image && (
            <Image
              unoptimized
              src={row.image}
              alt={row.name}
              width={160}
              height={100}
            />
          )}
          {row.address && <p>{row.address}</p>}
          {kind === "categories" && (
            <>
              <strong>{money(row.pricePerKg)} / kg</strong>
              <p className="break-words">{row.description}</p>
              <p>
                Accepted items · {row.examples?.join(", ") || "None listed"}
              </p>
            </>
          )}
          {row.stats && (
            <>
              <p>
                {row.email} · {row.phone || "Phone not provided"}
              </p>
              <p>
                Service areas · {row.coverage?.map((a) => a.name).join(", ")}
              </p>
              <p>
                {row.stats.assigned} assigned · {row.stats.completed} completed
                · {row.stats.grams / 1000} kg collected
              </p>
              <Records kind="requests" assigned={row.user} />
            </>
          )}
        </>
      )}
    </div>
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
        if (operator) {
          const active =
            catalog.data?.areas.filter((a) => row?.areas.includes(a._id)) ?? [];
          const selected = fd.getAll("areas");
          if (
            !row ||
            active.length !== selected.length ||
            active.some((a) => !selected.includes(a._id))
          )
            input.areas = selected;
          else delete input.areas;
          if (!input.phone) delete input.phone;
        }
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
      <label>
        Name
        <input defaultValue={row?.name} name="name" required minLength={2} maxLength={100} />
      </label>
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
          <label>
            Email
            <input
              required
              type="email"
              name="email"
              defaultValue={row?.email}
            />
          </label>
          <label>
            Phone
            <input
              type="tel"
              name="phone"
              pattern="[+]?[0-9]{7,15}"
              defaultValue={row?.phone}
            />
          </label>
          {!row && (
            <>
              <label>
                Temporary password (change required on first sign-in)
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

"use client";
import { useParams } from "next/navigation";
import Image from "next/image";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Records } from "./Records";
import {
  api,
  type Page,
  type Row,
  type Pickup,
  State,
  useData,
  useAction,
  useSession,
  root,
  money,
  title,
  date,
} from "./core";
function PrivatePhoto({ path, label }: { path: string; label: string }) {
  const [url, setUrl] = useState("");
  const { busy, run } = useAction();
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  if (url)
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        <Image
          unoptimized
          src={url}
          width={120}
          height={90}
          alt={label}
          className="mt-2 rounded-lg"
        />
      </a>
    );
  return (
    <button
      className="accent font-bold block"
      disabled={busy}
      onClick={() =>
        run(async () => setUrl(URL.createObjectURL(await api<Blob>(path))), "")
      }
    >
      {busy ? "Loading…" : label}
    </button>
  );
}
export function Details() {
  const { id } = useParams<{ id: string }>(),
    path = "/requests/" + id;
  const user = useSession().data!.user;
  const { data: r, error, mutate } = useData<Pickup>(path, 20000);
  const { busy, run } = useAction();
  const admin = user.role === "admin",
    operator = user.role === "operator",
    customer = user.role === "customer";
  const assign =
    admin && r && !["COMPLETED", "CANCELLED", "REJECTED"].includes(r.status);
  const staff = useData<Page<Row>>(
    assign ? "/operators?active=true&limit=100&areas=" + r.area : null,
  );
  const centers = useData<Page<Row>>(
    operator && r?.status === "PAID" ? "/centers?limit=100" : null,
  );
  const [line, index] = useState(0);
  const [checkout, setCheckout] = useState("");
  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("checkout");
    if (!customer || !state) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (state === "cancelled") {
      toast.info("Checkout cancelled. You can retry from this request.");
      return;
    }
    if (state === "success")
      api<{ paid: boolean }>(path + "/verify", {})
        .then(async (result) => {
          setCheckout(
            result.paid
              ? "Stripe verified your payment."
              : "Payment is still pending.",
          );
          await mutate();
        })
        .catch((e) => toast.error(e.message));
  }, [customer, path, mutate]);
  if (!r) return <State error={error} />;
  const status = r.status,
    item = r.items[line],
    remaining = (i: typeof item) =>
      i.actualGrams - i.recycledGrams - (i.discardedGrams ?? 0);
  function update(status: string, body: object = {}) {
    run(async () => {
      await api(path + "/status", { status, ...body }, "PATCH");
      await mutate();
    }, "Request updated");
  }
  const canCancel = ["REQUESTED", "APPROVED", "SCHEDULED"].includes(status);
  return (
    <div className="stack">
      <Link href={root(user) + "/requests"}>← All requests</Link>
      <section className="panel">
        <div className="flex flex-wrap gap-2">
          <span className="badgeEco">Request · {title(status)}</span>
          <span className="badgeEco">Payment · {title(r.paymentStatus)}</span>
        </div>
        <h1 className="mt-4">Pickup #{id.slice(-7)}</h1>
        <strong>{r.address}</strong>
        <p>
          Requested {date(r.createdAt)}
          {r.scheduledAt && (
            <>
              <br />
              Pickup · {date(r.scheduledAt)}
            </>
          )}
          {r.reason && (
            <>
              <br />
              {r.reason}
            </>
          )}
        </p>
        {r.areaName && <p>Service area · {r.areaName}</p>}
        {r.preferredDate && (
          <p>
            Preferred pickup · {r.preferredDate} · {r.timeSlot} (Dhaka)
          </p>
        )}
        {r.instructions && (
          <p className="break-words">Instructions · {r.instructions}</p>
        )}
        {r.collectedAt && <p>Collected · {date(r.collectedAt)}</p>}
        {r.collectionNotes && (
          <p className="break-words">Collection notes · {r.collectionNotes}</p>
        )}
        {r.operator && (
          <p>
            Assigned operator ·{" "}
            {r.operatorName ||
              staff.data?.data.find((s) => s.user === r.operator)?.name ||
              r.operator}
          </p>
        )}
        {r.proof && (
          <PrivatePhoto
            key={r.proof}
            path={r.proof}
            label="View collection photo"
          />
        )}
        <div className="overflow-x-auto my-4">
          <table>
            <thead>
              <tr>
                <th>Material</th>
                <th>Rate/kg</th>
                <th>Estimated</th>
                <th>Collected</th>
                <th>Recycled</th>
                <th>Discarded</th>
                <th>Processing</th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((x) => (
                <tr key={x.category}>
                  <td>
                    {x.name}
                    {x.description && (
                      <div className="max-w-56 whitespace-normal break-words text-sm">
                        {x.description}
                      </div>
                    )}
                    {x.image && (
                      <PrivatePhoto
                        key={x.image}
                        path={x.image}
                        label={"View " + x.name + " photo"}
                      />
                    )}
                  </td>
                  <td>{money(x.pricePerKg)}</td>
                  <td>{x.estimatedGrams} g</td>
                  <td>{x.actualGrams ? x.actualGrams + " g" : "—"}</td>
                  <td>{x.recycledGrams} g</td>
                  <td>{x.discardedGrams ?? 0} g</td>
                  <td>{x.processingStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        Estimate · {money(r.estimatedFee)}
        {r.finalFee != null && <h3>Final fee · {money(r.finalFee)}</h3>}
        {checkout && <p>{checkout}</p>}
      </section>
      <fieldset className="stack" disabled={busy}>
        {customer &&
          status === "AWAITING_PAYMENT" &&
          r.paymentStatus !== "PAID" && (
            <div className="panel">
              <p>Stripe test checkout only. Use sandbox payment details.</p>
              <button
                className="action"
                onClick={() =>
                  run(async () => {
                    const result = await api<{ url?: string; paid?: boolean }>(
                      path + "/checkout",
                      {},
                    );
                    if (result.url) location.assign(result.url);
                    else {
                      await mutate();
                      setCheckout(
                        result.paid ? "Verified" : "Pending verification",
                      );
                    }
                  }, "")
                }
              >
                {r.paymentStatus === "FAILED"
                  ? "Retry payment"
                  : r.paymentStatus === "PENDING"
                    ? "Resume checkout"
                    : "Pay now"}{" "}
                · {money(r.finalFee)}
              </button>
            </div>
          )}
        {assign && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const body = Object.fromEntries(new FormData(e.currentTarget));
              if (!confirm("Confirm operator assignment?")) return;
              if (status === "REQUESTED") update("APPROVED", body);
              else
                run(async () => {
                  await api(path + "/assignment", body, "PATCH");
                  await mutate();
                });
            }}
          >
            <label>
              Operator serving this area
              <select name="operator" required>
                <option value="">Choose operator</option>
                {staff.data?.data.map((x) => (
                  <option
                    key={x.user}
                    value={x.user}
                    disabled={x.user === r.operator}
                  >
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            {staff.error?.message}
            {staff.data && !staff.data.total && (
              <Link href="/admin/operators">
                No eligible operators. Manage coverage →
              </Link>
            )}
            <button className="action">
              {status === "REQUESTED" ? "Approve and assign" : "Reassign"}
            </button>
          </form>
        )}
        {(customer || admin) && canCancel && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const action =
                (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                  "value",
                ) === "REJECTED"
                  ? "REJECTED"
                  : "CANCELLED";
              if (
                confirm(
                  action === "REJECTED"
                    ? "Reject this request?"
                    : "Cancel this pickup?",
                )
              )
                update(
                  action,
                  Object.fromEntries(new FormData(e.currentTarget)),
                );
            }}
          >
            <label>
              Reason
              <input required name="reason" minLength={3} maxLength={300} />
            </label>
            {admin && status === "REQUESTED" && (
              <button className="secondary" value="REJECTED">
                Reject request
              </button>
            )}
            <button className="secondary">Cancel pickup</button>
          </form>
        )}
        {operator && status === "APPROVED" && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              update("SCHEDULED", {
                scheduledAt: new Date(
                  String(new FormData(e.currentTarget).get("time")),
                ).toISOString(),
              });
            }}
          >
            <label>
              Local pickup time
              <input required name="time" type="datetime-local" />
            </label>
            <button className="action">Confirm schedule</button>
          </form>
        )}
        {operator && ["SCHEDULED", "COLLECTED"].includes(status) && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              run(async () => {
                const f = form.get("image");
                if (
                  !(f instanceof File) ||
                  f.size > 3000000 ||
                  !["image/jpeg", "image/png", "image/webp"].includes(f.type)
                )
                  throw new Error("Choose a JPEG, PNG or WebP under 3 MB");
                await api(path + "/proof", form);
                await mutate();
              }, "Proof uploaded");
            }}
          >
            <label>
              Collection photo (optional)
              <input
                type="file"
                name="image"
                accept="image/jpeg,image/png,image/webp"
                required
              />
            </label>
            <button className="secondary">
              {busy ? "Uploading…" : "Upload proof"}
            </button>
          </form>
        )}
        {operator && status === "SCHEDULED" && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const at = form.get("collectedAt");
              if (confirm("Confirm the material was collected?"))
                update("COLLECTED", {
                  collectedAt: at
                    ? new Date(String(at)).toISOString()
                    : undefined,
                  collectionNotes: form.get("collectionNotes"),
                });
            }}
          >
            <label>
              Local collection date and time (leave blank for now)
              <input type="datetime-local" name="collectedAt" step="1" />
            </label>
            <label>
              Collection notes
              <textarea name="collectionNotes" maxLength={500} />
            </label>
            <button className="action">Mark collected</button>
          </form>
        )}
        {operator && status === "COLLECTED" && (
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (confirm("Finalize measured weights and calculate the fee?"))
                update("AWAITING_PAYMENT", {
                  items: r.items.map((x) => ({
                    category: x.category,
                    actualGrams: Number(f.get(x.category)),
                  })),
                });
            }}
          >
            <h3>Measured weights</h3>
            {r.items.map((x) => (
              <label key={x.category}>
                {x.name} (g)
                <input
                  type="number"
                  name={x.category}
                  required
                  min={1}
                  max={1000000}
                />
              </label>
            ))}
            <button className="action">Calculate final fee</button>
          </form>
        )}
        {operator &&
          status === "PAID" &&
          r.paymentStatus === "PAID" &&
          (r.items.every((x) => x.processingStatus === "PROCESSED") ? (
            <button
              className="action"
              onClick={() => {
                if (confirm("Finish this collection?")) update("COMPLETED");
              }}
            >
              Complete processing
            </button>
          ) : (
            <form
              className="panel stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form),
                  grams = Number(f.get("grams")),
                  discardedGrams = Number(f.get("discardedGrams"));
                if (
                  grams + discardedGrams > remaining(item) ||
                  grams + discardedGrams <= 0
                )
                  return toast.error(
                    "Check the combined quantity against remaining grams",
                  );
                if (confirm("Save these processing quantities?"))
                  run(async () => {
                    await api(path + "/recycling", {
                      category: item.category,
                      center: f.get("center"),
                      grams,
                      discardedGrams,
                    });
                    form.reset();
                    await mutate();
                  });
              }}
            >
              <h2>Record processing</h2>
              <label>
                Material
                <select
                  value={line}
                  onChange={(e) => index(Number(e.target.value))}
                >
                  {r.items.map((x, i) => (
                    <option key={i} value={i}>
                      {x.name} · {remaining(x)} g left
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Center
                <select name="center" required>
                  <option value="">Choose center</option>
                  {centers.data?.data.map((x) => (
                    <option value={x._id} key={x._id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              {centers.error?.message}
              {["grams", "discardedGrams"].map((k) => (
                <label key={k}>
                  {k === "grams" ? "Recycled" : "Non-recyclable"} (g)
                  <input
                    type="number"
                    required
                    min={0}
                    max={remaining(item)}
                    name={k}
                    defaultValue={0}
                  />
                </label>
              ))}
              <button disabled={!remaining(item)} className="action">
                Save quantities
              </button>
            </form>
          ))}
      </fieldset>
      <section className="panel">
        <h2>Request timeline</h2>
        {r.history.map((x, i) => (
          <div className="border-l-4 border-emerald-500 pl-4 py-3" key={i}>
            <strong>{title(x.status)}</strong> · {date(x.at)}
          </div>
        ))}
      </section>
      {["PAID", "COMPLETED"].includes(status) && (
        <Records kind="recycling" request={id} />
      )}
    </div>
  );
}

"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  api,
  type Pickup,
  type Catalog,
  State,
  useData,
  useAction,
  money,
} from "./core";
export function Book() {
  const { data, error } = useData<Catalog>("/public"),
    router = useRouter(),
    { busy, run } = useAction();
  const [weights, set] = useState<Record<string, string>>({}),
    [area, choose] = useState(""),
    [address, write] = useState(""),
    [review, show] = useState(false);
  if (!data) return <State error={error} />;
  if (!data.categories.length || !data.areas.length)
    return <State empty="No service available yet." />;
  const selected = data.categories.filter((x) => Number(weights[x._id]) > 0);
  const grams = (id: string) => Math.round(Number(weights[id]) * 1000);
  const estimate = Math.round(
    selected.reduce((n, x) => n + grams(x._id) * x.pricePerKg, 0) / 1000,
  );
  return (
    <>
      <h1>{review ? "Review pickup" : "Request pickup"}</h1>
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!review) return show(true);
          run(async () => {
            const r = await api<Pickup>("/requests", {
              area,
              address,
              items: selected.map((c) => ({
                category: c._id,
                estimatedGrams: grams(c._id),
              })),
            });
            router.replace("/dashboard/requests/" + r._id);
          }, "Pickup requested");
        }}
      >
        {review ? (
          <>
            <strong>
              {data.areas.find((a) => a._id === area)?.name} · {address}
            </strong>
            {selected.map((x) => (
              <div key={x._id}>
                {x.name} · {weights[x._id]} kg × {money(x.pricePerKg)}
              </div>
            ))}
          </>
        ) : (
          <>
            <label>
              Service area
              <select
                required
                value={area}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Select area</option>
                {data.areas.map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Pickup address
              <textarea
                required
                minLength={3}
                maxLength={300}
                value={address}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <h3>Estimated weights in kg</h3>
            <small>
              Enter a weight for each material to include. Leave other fields
              blank.
            </small>
            <div className="tiles">
              {data.categories.map((x) => (
                <label key={x._id}>
                  {x.name} · {money(x.pricePerKg)}/kg
                  <input
                    type="number"
                    min=".001"
                    step=".001"
                    max="1000"
                    placeholder="kg"
                    value={weights[x._id] ?? ""}
                    onChange={(e) =>
                      set({ ...weights, [x._id]: e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
          </>
        )}
        <h3>Estimated fee · {money(estimate)}</h3>
        <small>The final fee depends on collected weights.</small>
        {review && (
          <button
            type="button"
            className="secondary"
            onClick={() => show(false)}
          >
            Edit pickup
          </button>
        )}
        <button
          className="action"
          disabled={busy || !selected.length || selected.length > 30}
        >
          {review ? "Confirm request" : "Review pickup"}
        </button>
      </form>
    </>
  );
}

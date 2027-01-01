"use client";
import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import { type Photo, PhotoField, sendPhoto } from "./Photo";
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
  const [today] = useState(() => new Date(Date.now() + 21600000).toISOString().slice(0, 10));
  const [weights, set] = useState<Record<string, string>>({}),
    [area, choose] = useState(""),
    [address, write] = useState(""),
    [preferredDate, setDate] = useState(""),
    [timeSlot, setSlot] = useState(""),
    [instructions, setInstructions] = useState(""),
    [review, show] = useState(false);
  const [photos, setPhotos] = useState<Record<string, Photo | undefined>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  function changePhoto(id: string, photo?: Photo) {
    const old = photos[id];
    if (old) {
      URL.revokeObjectURL(old.src);
      previews.current.delete(old.src);
    }
    if (photo) previews.current.add(photo.src);
    setPhotos({ ...photos, [id]: photo });
  }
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
            const items = [];
            for (const { _id } of selected) {
              const photo = photos[_id];
              const upload =
                photo &&
                (await sendPhoto<{ uploadId: string }>(
                  "/categories/" + _id + "/waste-image",
                  photo,
                ));
              items.push({
                category: _id,
                estimatedGrams: grams(_id),
                description: notes[_id]?.trim() || undefined,
                uploadId: upload?.uploadId,
              });
            }
            const r = await api<Pickup>("/requests", {
              area,
              address,
              preferredDate,
              timeSlot,
              instructions,
              reviewedPrices: selected.map((x) => x.pricePerKg),
              items,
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
            <p>
              {preferredDate} · {timeSlot} (Dhaka)
            </p>
            {instructions && <p className="break-words">{instructions}</p>}
            {selected.map((x) => (
              <div key={x._id}>
                {x.name} · {weights[x._id]} kg × {money(x.pricePerKg)}
                {notes[x._id] && <p className="break-words">{notes[x._id]}</p>}
                {photos[x._id] && (
                  <Image
                    unoptimized
                    src={photos[x._id]!.src}
                    alt={x.name}
                    width={150}
                    height={100}
                    className="rounded-xl"
                  />
                )}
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
            <label>
              Preferred date (Dhaka)
              <input
                type="date"
                required
                min={today}
                value={preferredDate}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              Preferred time slot
              <select
                required
                value={timeSlot}
                onChange={(e) => setSlot(e.target.value)}
              >
                <option value="">Choose a time slot</option>
                <option>Morning</option>
                <option>Afternoon</option>
                <option>Evening</option>
              </select>
            </label>
            <label>
              Additional instructions (optional)
              <textarea
                maxLength={500}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
              />
            </label>
            <h3>Estimated weights in kg</h3>
            <small>
              Enter a weight for each material to include. Leave other fields
              blank.
            </small>
            <div className="tiles">
              {data.categories.map((x) => (
                <div key={x._id} className="stack">
                  <label>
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
                  {Number(weights[x._id]) > 0 && (
                    <>
                      <label>
                        {x.name} description (optional)
                        <textarea
                          maxLength={500}
                          value={notes[x._id] ?? ""}
                          onChange={(e) =>
                            setNotes({ ...notes, [x._id]: e.target.value })
                          }
                        />
                      </label>
                      <PhotoField
                        label={x.name + " photo (optional)"}
                        photo={photos[x._id]}
                        change={(photo) => changePhoto(x._id, photo)}
                      />
                    </>
                  )}
                </div>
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
            disabled={busy}
          >
            Edit pickup
          </button>
        )}
        <button
          className="action"
          disabled={busy || !selected.length || selected.length > 30}
        >
          {busy
            ? "Submitting pickup…"
            : review
              ? "Confirm request"
              : "Review pickup"}
        </button>
      </form>
    </>
  );
}

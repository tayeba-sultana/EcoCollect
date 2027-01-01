"use client";
import { useEffect, useState } from "react";
import { PhotoField, type Photo, sendPhoto, usePhotoCleanup } from "./Photo";
import Link from "next/link";
import { api, clear, home, type User, useAction, useSession } from "./core";
function redirect(user: User) {
  location.replace(
    user.role === "customer" &&
      new URLSearchParams(location.search).get("next") === "pickup"
      ? "/dashboard/request-pickup"
      : home(user),
  );
}
export function Account({ mode }: { mode: string }) {
  const { data, mutate } = useSession(),
    { busy, run } = useAction();
  const [photo, change] = useState<Photo>();
  usePhotoCleanup(photo);
  const user = data?.user,
    edit = mode === "profile",
    signup = mode === "register";
  useEffect(() => {
    if (user && !edit) redirect(user);
  }, [user, edit]);
  const heading = edit
    ? "Edit profile"
    : signup
      ? "Create account"
      : "Welcome back";
  return (
    <div className={edit ? "" : "soft blockspace min-h-[75vh]"}>
      <div className="panel mx-auto max-w-md w-[94%]">
        <div className="kicker">EcoCollect</div>
        <h2>{heading}</h2>
        {edit && user && user.role !== "admin" && (
          <fieldset disabled={busy} className="stack mb-5">
            <PhotoField
              label={user.image ? "Replace profile photo" : "Profile photo"}
              current={user.image}
              photo={photo}
              change={change}
            />
            {photo && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  run(async () => {
                    await sendPhoto("/profile/image", photo);
                    await mutate();
                    change(undefined);
                  }, "Profile photo updated")
                }
              >
                {busy ? "Uploading…" : "Save photo"}
              </button>
            )}
          </fieldset>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const body = Object.fromEntries(new FormData(e.currentTarget));
            run(
              async () => {
                await api(
                  edit
                    ? "/auth/update-user"
                    : signup
                      ? "/auth/sign-up/email"
                      : "/auth/sign-in/email",
                  body,
                );
                clear();
                const session = await mutate();
                if (!session)
                  throw new Error("Session unavailable. Please sign in again.");
                if (!edit) redirect(session.user);
              },
              edit ? "Profile updated" : "",
            );
          }}
        >
          <fieldset className="stack" disabled={busy}>
            {(edit || signup) && (
              <>
                <label>
                  Full name
                  <input
                    name="name"
                    defaultValue={user?.name}
                    required
                    minLength={2}
                    maxLength={100}
                  />
                </label>
                <label>
                  Phone
                  <input
                    name="phone"
                    type="tel"
                    placeholder="+880..."
                    defaultValue={user?.phone}
                    required
                    pattern="[+]?[0-9]{7,15}"
                  />
                </label>
              </>
            )}
            <label>
              Email
              <input
                type="email"
                name="email"
                required
                disabled={edit}
                defaultValue={edit ? user?.email : ""}
              />
            </label>
            {!edit && (
              <label>
                Password
                <input
                  type="password"
                  autoComplete={signup ? "new-password" : "current-password"}
                  name="password"
                  required
                  minLength={12}
                  maxLength={128}
                  placeholder="At least 12 characters"
                />
              </label>
            )}
            <button className="action">
              {busy
                ? "Please wait…"
                : edit
                  ? "Save changes"
                  : signup
                    ? "Create account"
                    : "Log in"}
            </button>
            {!edit && (
              <>
                <button
                  className="secondary"
                  type="button"
                  onClick={() =>
                    run(async () => {
                      const result = await api<{ url: string }>(
                        "/auth/sign-in/social",
                        {
                          provider: "google",
                          callbackURL:
                            location.origin + "/login" + location.search,
                        },
                      );
                      if (!result.url)
                        throw new Error("Google login unavailable");
                      location.assign(result.url);
                    }, "")
                  }
                >
                  Continue with Google
                </button>
                <Link
                  href={signup ? "/login" : "/register"}
                  className="text-center accent font-bold"
                >
                  {signup
                    ? "Already registered? Log in"
                    : "New here? Create an account"}
                </Link>
              </>
            )}
          </fieldset>
        </form>
      </div>
    </div>
  );
}

"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import Image from "next/image";
import { Leaf, Menu, X, MessageCircle, Send, ChevronDown } from "lucide-react";
import { Toaster } from "sonner";
import {
  api,
  useSession,
  root,
  home,
  clear,
  useAction,
  useData,
  type Catalog,
} from "./core";
const links = [
  ["/", "Home"],
  ["/services", "Services"],
  ["/waste-categories", "Waste categories"],
  ["/about", "About us"],
  ["/#faq", "FAQ"],
  ["/#contact", "Contact"],
];
function Brand() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2 font-extrabold text-2xl tracking-tighter"
    >
      <span className="brand">
        <Leaf />
      </span>
      EcoCollect
    </Link>
  );
}
export default function Shell({ children }: { children: ReactNode }) {
  const router = useRouter(),
    path = usePathname(),
    { data, isLoading, mutate } = useSession(),
    user = data?.user;
  const [open, set] = useState(false),
    { run } = useAction();
  const dashboard = /^\/(admin|dashboard|operator)(\/|$)/.test(path);
  const catalog = useData<Catalog>(dashboard ? null : "/public");
  return (
    <>
      <Toaster richColors position="top-center" />
      <header>
        <div className="wrap flex items-center justify-between h-19">
          <Brand />
          <nav
            className={open ? "nav expanded" : "nav"}
            onClick={() => set(false)}
          >
            {links.map(([url, label]) => (
              <Link
                key={url}
                className={path === url ? "selected" : ""}
                href={url}
              >
                {label}
              </Link>
            ))}
            {user ? (
              <Link href={home(user)}>Dashboard</Link>
            ) : (
              <Link className="sm:hidden!" href="/register">
                Register
              </Link>
            )}
          </nav>
          <div className="flex items-center gap-3">
            {isLoading ? (
              <div className="skeleton w-20 h-9" />
            ) : user ? (
              <details key={path} className="relative">
                <summary className="secondary cursor-pointer">
                  {user.image && (
                    <Image
                      unoptimized
                      src={user.image}
                      alt="Profile"
                      width={32}
                      height={32}
                      className="size-8 rounded-full object-cover"
                    />
                  )}
                  <span className={user.image ? "max-sm:hidden" : ""}>
                    {user.name.split(" ")[0]}
                  </span>
                  <ChevronDown size={15} />
                </summary>
                <div className="panel absolute right-0 grid gap-4 w-48">
                  <Link href={home(user)}>Dashboard</Link>
                  <Link href={root(user) + "/profile"}>Profile</Link>
                  <button
                    onClick={() =>
                      run(async () => {
                        await api("/auth/sign-out", {});
                        clear();
                        await mutate(null, false);
                        router.replace("/");
                      }, "")
                    }
                  >
                    Sign out
                  </button>
                </div>
              </details>
            ) : (
              <>
                <Link className="font-bold text-sm" href="/login">
                  Log in
                </Link>
                <Link className="action max-sm:hidden!" href="/register">
                  Get started
                </Link>
              </>
            )}
            <button
              aria-label="Toggle menu"
              aria-expanded={open}
              className="lg:hidden"
              onClick={() => set(!open)}
            >
              {open ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      {children}
      {!dashboard && (
        <footer>
          <div className="wrap grid gap-10 sm:grid-cols-3">
            <div>
              <Brand />
              <p>
                Doorstep collection and recycling, from pickup to processing.
              </p>
            </div>
            <div className="grid gap-2">
              {links.map(([url, label]) => (
                <Link key={url} href={url}>
                  {label}
                </Link>
              ))}
              {catalog.data?.categories.map((c) => (
                <Link key={c._id} href={"/waste-categories#category-" + c._id}>
                  {c.name}
                </Link>
              ))}
            </div>
            <div className="grid gap-2 content-start">
              <Link href="/privacy">Privacy policy</Link>
              <Link href="/terms">Terms of use</Link>
              <Link href={user ? home(user) : "/login"}>My account</Link>
              <div id="contact">
                <strong>Demo contact</strong>
                <p>
                  <a href="mailto:hello@ecocollect.example">
                    hello@ecocollect.example
                  </a>
                </p>
                <p>Social platforms (demo)</p>
                <a href="https://www.facebook.com/" rel="noreferrer">
                  Facebook
                </a>
                {" · "}
                <a href="https://www.instagram.com/" rel="noreferrer">
                  Instagram
                </a>
              </div>
            </div>
          </div>
          <div className="wrap mt-10 border-t border-white/20 pt-5">
            © {new Date().getFullYear()} EcoCollect
          </div>
        </footer>
      )}
      <Chat />
    </>
  );
}
type Message = { role: "user" | "model"; text: string; mode?: "semantic" | "generative" | "conversation" };
function Chat() {
  const [open, set] = useState(false),
    [messages, save] = useState<Message[]>([]),
    [input, write] = useState(""),
    [error, fail] = useState("");
  const { busy, run } = useAction();
  return (
    <div className="fixed right-4 bottom-4 z-40 grid justify-items-end gap-3">
      {open && (
        <div className="panel shadow-xl w-[min(355px,91vw)]">
          <h3>Recycling assistant</h3>
          <small>
            Local AI for sorting and pickups. Leave out personal and payment details.
          </small>
          <div className="flex flex-col-reverse overflow-auto h-[min(42vh,340px)] gap-3 my-3">
            {busy && <small role="status" aria-live="polite">
              Preparing a local AI reply… The first request may take up to 45 seconds.
            </small>}
            {error && <small role="alert">{error}</small>}
            {messages
              .slice()
              .reverse()
              .map((m, i) => (
                <div
                  key={i}
                  className={
                    "rounded-xl p-3 whitespace-pre-line " +
                    (m.role === "user"
                      ? "bg-emerald-100 ml-6"
                      : "bg-stone-100 mr-6")
                  }
                >
                  {m.role === "model" && <small className="block font-semibold mb-1">
                    {m.mode === "conversation" ? "EcoCollect assistant" :
                      m.mode === "semantic" ? "Semantic search · Recycling guide" : "Generated advice · Local AI"}
                  </small>}
                  {m.text}
                </div>
              ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || !input.trim()) return;
              const next: Message[] = [
                ...messages,
                { role: "user", text: input.trim() },
              ];
              write("");
              fail("");
              save(next);
              run(async () => {
                try {
                  const { text, mode } = await api<Pick<Message, "text" | "mode">>("/chat", {
                    messages: next.slice(-9).map(({role, text}) => ({role, text})),
                  });
                  save([...next, { role: "model", text, mode }]);
                } catch (e) {
                  fail((e as Error).message);
                  write(input);
                  save(messages);
                }
              }, "");
            }}
          >
            <input
              disabled={busy}
              required
              maxLength={800}
              aria-label="Ask about recycling"
              value={input}
              onChange={(e) => write(e.target.value)}
              placeholder="Can I recycle this?"
            />
            <button className="action" disabled={busy} aria-label="Send">
              <Send size={18} />
            </button>
          </form>
        </div>
      )}
      <button
        aria-label="Recycling assistant"
        onClick={() => set(!open)}
        className="rounded-full bg-emerald-700 text-white p-4 shadow-lg"
      >
        {open ? <X /> : <MessageCircle />}
      </button>
    </div>
  );
}

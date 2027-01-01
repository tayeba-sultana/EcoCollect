"use client";
import { motion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Recycle,
  Leaf,
  Truck,
  ShieldCheck,
  Scale,
  Package,
  Milk,
  Newspaper,
  MapPin,
  CalendarCheck,
  ClipboardList,
} from "lucide-react";
import { type Catalog, State, useData, useSession, home, money } from "./core";
const info = {
  about: [
    "About EcoCollect",
    "We connect households with local collection operators. Our goal is to make sorting, pickup and recycling easier to follow.",
    "A customer submits a pickup in a covered area. A dispatcher checks the request and assigns an operator. Each measured weight and recycling entry stays linked to that pickup.",
  ],
  services: [
    "Collection services",
    "Request a doorstep pickup for several materials together. Separate them before collection so the operator can weigh each one accurately.",
    "Your dashboard shows scheduling, estimated prices, measured weights, the final fee and recorded recycling outcomes.",
  ],
  privacy: [
    "Privacy policy",
    "EcoCollect stores account details, contact information, collection addresses, submitted photos, activity and transaction references. Authorized staff use them to coordinate and document pickups.",
    "Sessions use cookies. Google handles optional sign-in, Stripe processes test checkout, and Cloudinary hosts uploaded images. The recycling assistant runs locally on the EcoCollect server for sorting and pickup guidance; it uses public waste-category context and rejects personal or payment-related questions. Avoid sharing private information in messages or photos. Edit account details in your profile.",
  ],
  terms: [
    "Terms of use",
    "Use accurate contact details and weights. Request collection only for accepted materials in a listed service area. Keep items separated and ready at your scheduled time.",
    "Estimates use submitted weights. The final amount uses the original unit prices and measured weights. Checkout operates in test mode only. You can cancel before collection. Do not upload images without permission.",
  ],
};
const why = [
  [
    "Doorstep service",
    "Choose your area and track the scheduled visit from your dashboard.",
    Truck,
  ],
  [
    "Transparent fees",
    "See the rate per kilogram before you book and compare measured weights after pickup.",
    Scale,
  ],
  [
    "A clear record",
    "Follow each status change and see how much material was recovered.",
    ShieldCheck,
  ],
] as const;
const steps = [
  [
    "Request a pickup",
    "Select materials, estimate their weights and add your address.",
    ClipboardList,
  ],
  [
    "Get a time",
    "Your assigned operator confirms the pickup date and time.",
    CalendarCheck,
  ],
  [
    "Track recycling",
    "Review the final fee, check out in test mode and follow processing.",
    Recycle,
  ],
] as const;
const questions = [
  [
    "What does a pickup cost?",
    "Each material has its own rate per kilogram. We use the original rates and measured weights to calculate the final amount.",
  ],
  [
    "Can I combine materials?",
    "Yes. Add each category once with its own weight and keep the materials separate for collection.",
  ],
  [
    "Can I cancel?",
    "Open the request in your dashboard and select Cancel before it is collected.",
  ],
  [
    "How do I pay?",
    "After weighing, open your request and select Pay now. This version uses Stripe test mode only.",
  ],
];
export function Public({ section }: { section: string }) {
  const { data, error } = useData<Catalog>("/public"),
    { data: session } = useSession();
  const user = session?.user,
    cta = user
      ? user.role === "customer"
        ? "/dashboard/request-pickup"
        : home(user)
      : "/login?next=pickup";
  const landing = section === "home",
    intro = info[section as keyof typeof info];
  const book = (
    <Link href={cta} className="action">
      {user && user.role !== "customer" ? "My dashboard" : "Request pickup"}{" "}
      <ArrowRight size={18} />
    </Link>
  );
  return (
    <main>
      {landing && (
        <section className="hero">
          <div className="wrap grid lg:grid-cols-[1.05fr_1fr] items-center gap-12 lg:gap-16">
            <motion.div initial={{ y: 12 }} animate={{ y: 0 }}>
              <div className="kicker">
                <Leaf size={17} /> Smart waste collection
              </div>
              <h1>
                Cleaner homes.
                <br />
                <span className="accent">Greener cities.</span>
              </h1>
              <p>
                Book a doorstep waste pickup, track your collection and see how
                much gets recycled. All in one place.
              </p>
              <div className="flex gap-3 flex-wrap">
                {book}
                <Link href="#how" className="secondary">
                  How it works
                </Link>
              </div>
            </motion.div>
            <div className="relative">
              <Image
                src="/collection.png"
                width={1254}
                height={1254}
                alt="Recycling bins for bottles, mixed recyclables and cardboard surrounded by greenery"
                priority
              />
              <div className="absolute bottom-5 -left-3 sm:-left-7 rounded-2xl bg-white p-4 flex gap-3 shadow-lg items-center">
                <span className="symbol">
                  <MapPin />
                </span>
                <div>
                  <strong>Local collection</strong>
                  <div className="text-xs">From your doorstep</div>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
      {intro && (
        <section className="soft blockspace">
          <div className="wrap">
            <div className="kicker">EcoCollect</div>
            <h1>{intro[0]}</h1>
            {intro.slice(1).map((x) => (
              <p key={x} className="text-lg">
                {x}
              </p>
            ))}
            {["about", "services"].includes(section) && book}
          </div>
        </section>
      )}
      {["home", "waste-categories", "services"].includes(section) && (
        <section className="wrap blockspace">
          <div className="kicker">Waste categories</div>
          <div className="flex flex-wrap items-center justify-between mb-6">
            <h2>What we collect</h2>
            {landing ? (
              <Link href="/waste-categories" className="accent font-bold">
                All categories →
              </Link>
            ) : (
              book
            )}
          </div>
          {!data || !data.categories.length ? (
            <State
              error={error}
              empty={data ? "No materials are currently listed." : undefined}
            />
          ) : (
            <div className="tiles">
              {data.categories.slice(0, landing ? 3 : undefined).map((c) => {
                const Icon = /paper/i.test(c.name)
                  ? Newspaper
                  : /glass|plastic/i.test(c.name)
                    ? Milk
                    : Package;
                return (
                  <div className="panel scroll-mt-24" key={c._id} id={"category-"+c._id}>
                    {c.image && (
                      <Image
                        unoptimized
                        src={c.image}
                        alt={c.name}
                        width={640}
                        height={360}
                        className="w-full aspect-video object-cover rounded-xl mb-4"
                      />
                    )}
                    <div className="flex items-center justify-between">
                      <span className="symbol">
                        <Icon />
                      </span>
                      <span className="badgeEco">
                        {money(c.pricePerKg)} / kg
                      </span>
                    </div>
                    <h3>{c.name}</h3>
                    {c.description && (
                      <p className="break-words">{c.description}</p>
                    )}
                    <details>
                      <summary className="accent">
                        Category and pickup details
                      </summary>
                      {!!c.examples?.length && (
                        <p className="break-words">
                          <strong>Accepted items</strong> ·{" "}
                          {c.examples.join(", ")}
                        </p>
                      )}
                      <p>
                        Pack {c.name.toLowerCase()} separately. A 5 kg pickup
                        costs {money(c.pricePerKg * 5)} at this rate.
                      </p>
                      {book}
                    </details>
                  </div>
                );
              })}
            </div>
          )}
          {!landing && data && (
            <p>
              Service areas ·{" "}
              {data.areas.map((x) => x.name).join(", ") ||
                "None currently listed"}
            </p>
          )}
        </section>
      )}
      {["home", "about", "services"].includes(section) &&
        [why, steps].map((cards, i) => (
          <section
            className={"blockspace " + (!i ? "soft" : "")}
            id={i ? "how" : "why"}
            key={i}
          >
            <div className="wrap">
              <h2>{i ? "How it works" : "Why choose EcoCollect?"}</h2>
              <div className="tiles mt-9">
                {cards.map(([heading, desc, Icon], j) => (
                  <article key={heading}>
                    <div className="kicker">
                      <Icon />
                      {i ? "Step 0" + (j + 1) : ""}
                    </div>
                    <h3>{heading}</h3>
                    <p>{desc}</p>
                  </article>
                ))}
              </div>
            </div>
          </section>
        ))}
      {landing && (
        <>
          <section className="wrap rounded-3xl bg-emerald-950 text-white p-9 sm:p-14 grid sm:grid-cols-[1fr_auto] gap-6 items-center">
            <div>
              <h2>Good recycling starts at home.</h2>
              <p className="text-emerald-100!">
                Keep paper dry, empty your containers and separate materials
                before pickup. Ask our recycling assistant when you’re unsure
                where something belongs.
              </p>
              {book}
            </div>
            <Recycle className="text-lime-300" size={136} />
          </section>
          <section className="wrap blockspace">
            <h2>Our environmental impact</h2>
            {data ? (
              <div className="tiles">
                {[
                  [data.completed, "Completed pickups"],
                  [data.grams / 1000 + " kg", "Recorded as recycled"],
                  [data.areas.length, "Active service areas"],
                ].map(([n, s]) => (
                  <div key={s} className="panel">
                    <strong className="text-4xl accent block">{n}</strong>
                    {s}
                  </div>
                ))}
              </div>
            ) : (
              <State error={error} />
            )}
          </section>
          <section id="faq" className="blockspace soft">
            <div className="wrap">
              <h2>Frequently asked questions</h2>
              {questions.map(([q, a]) => (
                <details className="border-b border-green-900/15 py-5" key={q}>
                  <summary className="font-bold text-lg">{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}

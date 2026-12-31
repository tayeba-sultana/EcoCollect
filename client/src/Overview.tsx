"use client";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { State, useData, useSession, money, title } from "./core";
import { Records } from "./Records";
type Stats = {
  statuses: { _id: string; count: number }[];
  payments: { total: number; count: number };
  recycling: { _id: string; grams: number }[];
  customers?: number;
  activeOperators?: number;
  unread: number;
};
export function Overview() {
  const { data, error } = useData<Stats>("/dashboard", 30000),
    user = useSession().data!.user;
  if (!data) return <State error={error} />;
  const count = (s: string) =>
    data.statuses.find((x) => x._id === s)?.count ?? 0;
  const stats: Record<string, string | number> = {
    "Total requests": data.statuses.reduce((n, x) => n + x.count, 0),
    Scheduled: count("SCHEDULED"),
    "Awaiting payment": count("AWAITING_PAYMENT"),
    Completed: count("COMPLETED"),
    "Test payments": money(data.payments.total),
    Recycled: data.recycling.reduce((n, x) => n + x.grams, 0) / 1000 + " kg",
  };
  if (user.role === "admin")
    Object.assign(stats, {
      Customers: data.customers,
      "Active operators": data.activeOperators,
      "Unread notices": data.unread,
    });
  return (
    <div className="stack">
      <h1>Welcome, {user.name.split(" ")[0]}</h1>
      <div className="grid grid-cols-2 xl:grid-cols-3 gap-4">
        {Object.entries(stats).map(([s, n]) => (
          <div className="panel" key={s}>
            {s}
            <strong className="text-2xl accent block mt-2">{n}</strong>
          </div>
        ))}
      </div>
      <div className="panel">
        <h2>Requests by status</h2>
        {data.statuses.length ? (
          <ResponsiveContainer
            width="100%"
            height={Math.max(185, data.statuses.length * 46)}
          >
            <BarChart layout="vertical" data={data.statuses}>
              <CartesianGrid horizontal={false} stroke="#e6eee9" />
              <XAxis type="number" allowDecimals={false} />
              <YAxis
                type="category"
                dataKey="_id"
                width={117}
                tickFormatter={title}
                fontSize={12}
              />
              <Tooltip />
              <Bar dataKey="count" fill="#108661" radius={6} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p>No requests to chart yet.</p>
        )}
      </div>
      <Records kind="requests" recent />
    </div>
  );
}

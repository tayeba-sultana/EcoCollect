"use client";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { State, useData, useSession, money, title } from "./core";
import { Records } from "./Records";
type Weight = { kg: number; count: number };
type Named = { name: string; names?: string[] };
type Processing = { recycledKg: number; nonRecycledKg: number; processedKg: number };
type Stats = {
  statuses: { _id: string; count: number }[];
  payments: { total: number; count: number };
  totals: Weight;
  categories?: (Named & { kg: number })[];
  monthlyCollections?: (Weight & { _id: string })[];
  monthlyRevenue?: { _id: string; count: number; total: number }[];
  areas?: (Named & Weight)[];
  centers?: (Named & Processing & { count: number })[];
  processing?: Processing;
  customers?: number;
  operators?: number;
};
const kg = (n: number) => n.toLocaleString("en-BD", { maximumFractionDigits: 3 }) + " kg";
const label = (r: Named) => r.names?.length ? r.names.join(" / ") : r.name;
const colors = ["#108661", "#84cc16", "#0ea5a4", "#f59e0b", "#64748b", "#ef4444"];
function Report({ heading, columns, rows }: {
  heading: string; columns: string[]; rows: (string | number)[][];
}) {
  return (
    <section className="panel">
      <h2>{heading}</h2>
      {rows.length ? (
        <div className="overflow-x-auto" tabIndex={0}>
          <table aria-label={heading}>
            <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => (
                <td key={columns[j]} className={j ? "tabular-nums" : "whitespace-normal break-words"}>{cell}</td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p>No records yet.</p>}
    </section>
  );
}
function ChartCard({ title: heading, children }: { title: string; children: React.ReactNode }) {
  return <section className="panel"><h2>{heading}</h2>{children}</section>;
}
export function Overview() {
  const { data, error } = useData<Stats>("/dashboard", 30000),
    user = useSession().data!.user;
  if (!data) return <State error={error} />;
  const count = (s: string) =>
    data.statuses.find((x) => x._id === s)?.count ?? 0;
  const total = data.statuses.reduce((n, x) => n + x.count, 0);
  const admin = user.role === "admin";
  const shared = {
    "Pending Requests": count("REQUESTED"),
    "Scheduled Pickups": count("SCHEDULED"),
  };
  const stats = admin ? {
    "Total Customers": data.customers,
    "Total Operators": data.operators,
    "Total Collection Requests": total,
    ...shared,
    "Completed Requests": count("COMPLETED"),
    "Total Waste Collected": kg(data.totals.kg),
    "Total Recycled Waste": kg(data.processing!.recycledKg),
    "Total Revenue": money(data.payments.total),
  } : user.role === "operator" ? {
    "Total Assigned Requests": total,
    "New Assigned Requests": count("APPROVED"),
    "Scheduled Pickups": count("SCHEDULED"),
    "Collected Requests": data.totals.count,
    "Completed Requests": count("COMPLETED"),
    "Total Waste Collected": kg(data.totals.kg),
  } : {
    "Total Requests": total,
    ...shared,
    "Completed Collections": count("COMPLETED"),
    "Total Waste Collected": kg(data.totals.kg),
    "Total Amount Paid": money(data.payments.total),
  };
  const categoryData = (data.categories ?? []).map((r) => ({ name: label(r), kg: Number(r.kg.toFixed(3)) }));
  const processingData = data.processing
    ? [
        { name: "Recycled", kg: Number(data.processing.recycledKg.toFixed(3)) },
        { name: "Non-recycled", kg: Number(data.processing.nonRecycledKg.toFixed(3)) },
      ].filter((r) => r.kg > 0)
    : [];
  return (
    <div className="stack">
      <h1>Welcome, {user.name.split(" ")[0]}</h1>
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {Object.entries(stats).map(([s, n]) => (
          <div className="panel" key={s}>
            {s}
            <strong className="text-2xl accent block mt-2 break-words">{n}</strong>
          </div>
        ))}
      </div>

      <ChartCard title="Collection request status distribution">
        {data.statuses.length ? (
          <ResponsiveContainer width="100%" height={Math.max(185, data.statuses.length * 46)}>
            <BarChart layout="vertical" data={data.statuses}>
              <CartesianGrid horizontal={false} stroke="#e6eee9" />
              <XAxis type="number" allowDecimals={false} />
              <YAxis type="category" dataKey="_id" width={117} tickFormatter={title} fontSize={12} />
              <Tooltip />
              <Bar dataKey="count" fill="#108661" radius={6} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p>No requests to chart yet.</p>
        )}
      </ChartCard>

      {data.monthlyCollections && (
        <ChartCard title="Monthly collection requests">
          {data.monthlyCollections.length ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={data.monthlyCollections}>
                <CartesianGrid vertical={false} stroke="#e6eee9" />
                <XAxis dataKey="_id" fontSize={12} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" name="Requests" fill="#108661" radius={6} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p>No collection data yet.</p>
          )}
        </ChartCard>
      )}

      {data.categories && (
        <ChartCard title="Waste category distribution">
          {categoryData.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={categoryData} dataKey="kg" nameKey="name" outerRadius={95} label>
                  {categoryData.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => kg(Number(value ?? 0))} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p>No collected category data yet.</p>
          )}
        </ChartCard>
      )}

      {admin && data.processing && (
        <ChartCard title="Recycled vs non-recycled waste">
          {processingData.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={processingData} dataKey="kg" nameKey="name" outerRadius={95} label>
                  {processingData.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => kg(Number(value ?? 0))} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p>No processed waste data yet.</p>
          )}
        </ChartCard>
      )}

      {admin && data.monthlyRevenue && (
        <ChartCard title="Monthly revenue">
          {data.monthlyRevenue.length ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={data.monthlyRevenue.map((r) => ({ ...r, revenue: r.total / 100 }))}>
                <CartesianGrid vertical={false} stroke="#e6eee9" />
                <XAxis dataKey="_id" fontSize={12} />
                <YAxis />
                <Tooltip formatter={(value) => money(Math.round(Number(value ?? 0) * 100))} />
                <Bar dataKey="revenue" name="Revenue (BDT)" fill="#0ea5a4" radius={6} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p>No revenue data yet.</p>
          )}
        </ChartCard>
      )}

      {data.categories && (
        <Report heading="Collected waste by category" columns={["Category", "Collected"]}
          rows={data.categories.map((r) => [label(r), kg(r.kg)])} />
      )}
      {data.monthlyCollections && (
        <Report heading="Monthly collections" columns={["Month (Dhaka)", "Pickups", "Collected"]}
          rows={data.monthlyCollections.map((r) => [r._id, r.count, kg(r.kg)])} />
      )}
      {admin && data.processing && (
        <>
          <Report heading="Recyclable and non-recyclable waste"
            columns={["Recycled", "Non-recycled", "Total processed"]}
            rows={data.processing.processedKg ? [[kg(data.processing.recycledKg),
              kg(data.processing.nonRecycledKg), kg(data.processing.processedKg)]] : []} />
          <Report heading="Monthly revenue" columns={["Month (Dhaka)", "Transactions", "Revenue (BDT)"]}
            rows={data.monthlyRevenue!.map((r) => [r._id, r.count, money(r.total)])} />
          <Report heading="Collections by service area" columns={["Area", "Pickups", "Collected"]}
            rows={data.areas!.map((r) => [label(r), r.count, kg(r.kg)])} />
          <Report heading="Recycling center performance"
            columns={["Center", "Requests", "Processed", "Recycled", "Non-recycled"]}
            rows={data.centers!.map((r) => [r.name, r.count, kg(r.processedKg),
              kg(r.recycledKg), kg(r.nonRecycledKg)])} />
        </>
      )}
      <Records kind="requests" recent />
    </div>
  );
}

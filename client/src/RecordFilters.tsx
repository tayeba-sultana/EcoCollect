import useSWR from "swr";
import { api, title, useSession, type Page, type Row } from "./core";

type Filters = Record<string, string>;
type Choice = [string, string];
const sorts: Record<string, Choice[]> = {
  requests: [
    ["createdAt", "Request date"],
    ["scheduledAt", "Scheduled date"],
    ["estimatedFee", "Estimated fee"],
    ["finalFee", "Final fee"],
  ],
  payments: [
    ["paidAt", "Payment date"],
    ["amount", "Payment amount"],
  ],
  recycling: [
    ["createdAt", "Processing date"],
    ["processedGrams", "Processed weight"],
    ["actualGrams", "Actual weight"],
    ["grams", "Recycled weight"],
    ["discardedGrams", "Non-recycled weight"],
  ],
};
const hints: Filters = {
  requests: "Request # or customer name",
  operators: "Name or email",
  customers: "Name or email",
  payments: "Request # or transaction ID",
  recycling: "Waste category",
  areas: "Area name",
  centers: "Name or address",
  categories: "Category name",
  notifications: "Notification message",
};
async function options(path: string) {
  const rows: Row[] = [];
  for (let page = 1; ; page++) {
    const result = await api<Page<Row>>(
      "/" + path + "?sort=name&order=asc&limit=100&page=" + page,
    );
    rows.push(...result.data);
    if (rows.length >= result.total || !result.data.length) return rows;
  }
}
function CatalogFilter({
  path,
  label,
  value,
  change,
}: {
  path: string;
  label: string;
  value: string;
  change: (value: string) => void;
}) {
  const user = useSession().data!.user;
  const { data, error } = useSWR(["filter-options", path, user.id], () =>
    options(path),
  );
  return (
    <label className="min-w-0">
      {label}
      <select
        disabled={!data}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">
          {error ? "Unable to load options" : data ? "All" : "Loading…"}
        </option>
        {data?.map((row) => (
          <option
            key={row._id}
            value={path === "operators" ? row.user : row._id}
          >
            {row.name}
            {path === "operators" ? " · " + row.email : ""}
            {row.active === false ? " (inactive)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
export function RecordFilters({
  kind,
  role,
  values,
  update,
  stages,
}: {
  kind: string;
  role: string;
  values: Filters;
  update: (values: Filters) => void;
  stages: string[];
}) {
  const admin = role === "admin",
    requests = kind === "requests",
    recycling = kind === "recycling";
  const manage = ["categories", "operators", "areas", "centers"].includes(kind);
  const customers = kind === "customers";
  const notifications = kind === "notifications";
  const fields: Choice[] = sorts[kind] ?? [["createdAt", "Creation date"]];
  const available = manage || customers
    ? [...fields, ["name", "Name"] as Choice]
    : fields;
  if (kind === "categories") available.push(["pricePerKg", "Price per kg"]);
  if (kind === "centers") available.push(["address", "Address"]);
  const set = (key: string, value: string) =>
    update({ ...values, [key]: value });
  const input = (key: string) => ({
    value: values[key] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      set(key, e.target.value),
  });
  const select = (
    key: string,
    label: string,
    choices: Choice[],
    fallback = "",
  ) => (
    <label className="min-w-0">
      {label}
      <select
        value={values[key] || fallback}
        onChange={(e) => set(key, e.target.value)}
      >
        {!fallback && <option value="">All</option>}
        {choices.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const statuses = (list: string[]): Choice[] =>
    list.map((key) => [key, title(key)]);
  const catalog = (key: string, path: string, label: string) => (
    <CatalogFilter
      path={path}
      label={label}
      value={values[key] ?? ""}
      change={(v) => set(key, v)}
    />
  );
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 items-end gap-3">
      <label className="min-w-0">
        Search
        <input
          type="search"
          maxLength={80}
          placeholder={
            requests && role === "customer"
              ? "Request #, address or material"
              : (hints[kind] ?? "Search")
          }
          {...input("q")}
        />
      </label>
      {(manage || customers) &&
        select("active", "Status", [
          ["true", "Active"],
          ["false", "Inactive"],
        ])}
      {notifications &&
        select("read", "Read status", [
          ["false", "Unread"],
          ["true", "Read"],
        ])}
      {requests && select("status", "Request status", statuses(stages))}
      {admin &&
        (requests || kind === "payments") &&
        select(
          "paymentStatus",
          "Payment status",
          statuses(["UNPAID", "PENDING", "PAID", "FAILED"]),
        )}
      {admin && requests && catalog("operator", "operators", "Operator")}
      {admin &&
        (requests || kind === "operators") &&
        catalog(requests ? "area" : "areas", "areas", "Service area")}
      {admin && (requests || kind === "payments") && (
        <>
          <label className="min-w-0">
            From (Dhaka)
            <input
              type="date"
              max={values.to || undefined}
              {...input("from")}
            />
          </label>
          <label className="min-w-0">
            Through (Dhaka)
            <input
              type="date"
              min={values.from || undefined}
              {...input("to")}
            />
          </label>
        </>
      )}
      {role === "operator" && requests && (
        <label className="min-w-0">
          Pickup date (Dhaka)
          <input type="date" {...input("pickupDate")} />
        </label>
      )}
      {recycling && (
        <>
          {catalog("category", "categories", "Waste category")}
          {catalog("center", "centers", "Recycling center")}
          {select("processingStatus", "Processing status", [
            ["PENDING", "PENDING"],
            ["PROCESSED", "PROCESSED"],
          ])}
        </>
      )}
      {select("sort", "Sort by", available, available[0][0])}
      {select(
        "order",
        "Order",
        [
          ["desc", "Descending"],
          ["asc", "Ascending"],
        ],
        "desc",
      )}
      <button className="secondary" type="button" onClick={() => update({})}>
        Reset filters
      </button>
    </div>
  );
}

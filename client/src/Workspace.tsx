"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  Settings,
  MapPin,
  Recycle,
  PlusCircle,
  Wallet,
  BriefcaseBusiness,
  Factory,
  Boxes,
  Users,
} from "lucide-react";
import {
  Notice,
  State,
  useSession,
  api,
  clear,
  useAction,
  home,
  root,
  useData,
  type Page,
  type Row,
  type User,
  title,
} from "./core";
export function Workspace({
  children,
  role,
}: {
  children: React.ReactNode;
  role: string;
}) {
  const { data, isLoading, error, mutate } = useSession();
  const { busy, run } = useAction();
  if (isLoading || error) return <State error={error} />;
  if (!data) return <Notice code="401">Sign in to view your dashboard.</Notice>;
  if (role !== data.user.role)
    return <Notice code="403">Access denied for this account.</Notice>;
  if (data.user.mustChangePassword)
    return (
      <form
        className="panel stack max-w-md mx-auto my-10"
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          run(async () => {
            await api("/auth/change-password", {
              ...values,
              revokeOtherSessions: true,
            });
            clear();
            await mutate();
          }, "Password updated");
        }}
      >
        <h1>Replace temporary password</h1>
        <label>
          Temporary password
          <input
            required
            type="password"
            name="currentPassword"
            autoComplete="current-password"
          />
        </label>
        <label>
          New password
          <input
            required
            type="password"
            name="newPassword"
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
        </label>
        <button className="action" disabled={busy}>
          Change password
        </button>
      </form>
    );
  return (
    <div className="soft">
      <div className="wrap workspace">
        <Side user={data.user} />
        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
function Side({ user }: { user: User }) {
  const path = usePathname(),
    base = root(user);
  const { data } = useData<Page<Row>>(
    "/notifications?read=false&limit=1",
    45000,
  );
  const routes = {
    dashboard: LayoutDashboard,
    "request-pickup": PlusCircle,
    requests: ClipboardList,
    payments: Wallet,
    recycling: Recycle,
    categories: Boxes,
    areas: MapPin,
    operators: BriefcaseBusiness,
    centers: Factory,
    customers: Users,
    notifications: Bell,
    profile: Settings,
  };
  const visible = [
    "dashboard",
    "requests",
    "notifications",
    "profile",
    ...(user.role === "admin"
      ? ["categories", "areas", "operators", "centers", "customers", "payments", "recycling"]
      : user.role === "operator"
        ? ["recycling"]
        : ["request-pickup", "payments"]),
  ];
  return (
    <aside>
      <div className="kicker">{user.role} workspace</div>
      <div className="sidebar">
        {Object.entries(routes)
          .filter(([k]) => visible.includes(k))
          .map(([k, Icon]) => {
            const url = k === "dashboard" ? home(user) : base + "/" + k;
            return (
              <Link
                className={path === url ? "current" : ""}
                key={k}
                href={url}
              >
                <Icon size={18} />
                {title(k.replace("-", " "))}
                {k === "notifications" && data?.total ? (
                  <span className="badgeEco">{data.total}</span>
                ) : null}
              </Link>
            );
          })}
      </div>
    </aside>
  );
}

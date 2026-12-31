import { Workspace } from "@/Workspace";
export default function Layout({ children }: { children: React.ReactNode }) {
  return <Workspace role="customer">{children}</Workspace>;
}

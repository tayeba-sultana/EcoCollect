import "@fontsource-variable/manrope";
import "./globals.css";
import Shell from "../Shell";
export const metadata = {
  title: "EcoCollect | Waste collection & recycling",
  description:
    "Book a doorstep pickup, track collection and see what gets recycled.",
  icons: { icon: "/leaf.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

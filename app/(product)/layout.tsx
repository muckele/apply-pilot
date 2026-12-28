import { AppShell } from "@/components/app-shell";

import "./product.css";

// Room for the daily job search that runs after a page is sent (lib/page-context.ts).
export const maxDuration = 300;

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}

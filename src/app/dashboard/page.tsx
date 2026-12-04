import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import Dashboard from "./dashboard";

export default async function DashboardPage() {
  if (!(await getSession())) redirect("/login");
  return <Dashboard />;
}

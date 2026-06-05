import { NavBar } from "./NavBar";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ice-50 flex flex-col">
      <NavBar />
      <main className="flex-1">{children}</main>
    </div>
  );
}

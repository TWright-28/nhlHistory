import { Link, useLocation } from "react-router-dom";
import { Network } from "lucide-react";

interface NavBarProps {
  dark?: boolean;
}

export function NavBar({ dark = false }: NavBarProps) {
  const { pathname } = useLocation();
  const isExplore = pathname === "/explore";

  const barCls  = dark
    ? "bg-slate-900/95 border-slate-700/40"
    : "bg-white/95 border-ice-200 shadow-sm";
  const brandCls = dark ? "text-blue-400" : "text-rink";
  const linkCls  = dark
    ? "text-slate-400 hover:text-slate-100 hover:bg-slate-800"
    : "text-ice-600 hover:text-rink hover:bg-ice-50";
  const activeCls = dark
    ? "bg-slate-800 text-slate-100 font-semibold"
    : "bg-ice-100 text-rink font-semibold";
  const iconBg   = dark ? "bg-blue-600" : "bg-rink";

  return (
    <nav className={`sticky top-0 z-40 backdrop-blur border-b ${barCls}`}>
      <div className="container-app h-14 flex items-center gap-4">
        {/* Brand */}
        <Link to="/" className="flex items-center gap-2 no-underline shrink-0">
          <div className={`w-7 h-7 rounded-lg ${iconBg} flex items-center justify-center`}>
            <Network className="w-4 h-4 text-white" />
          </div>
          <span className={`font-bold text-sm ${brandCls}`}>NHL Graph</span>
        </Link>

        {/* Nav links */}
        <div className="flex items-center gap-0.5 flex-1">
          {[
            { to: "/",             label: "Home" },
            { to: "/explore",      label: "Explore" },
            { to: "/leaderboards", label: "Leaderboards" },
            { to: "/teams",        label: "Teams" },
          ].map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              className={`px-3 py-1.5 rounded-lg text-sm transition-colors no-underline ${
                pathname === to ? activeCls : linkCls
              }`}
            >
              {label}
            </Link>
          ))}
        </div>

        {/* CTA - hidden on explore page */}
        {!isExplore && (
          <Link
            to="/explore"
            className="btn-primary px-4 py-1.5 text-sm no-underline shrink-0"
          >
            Open Explorer →
          </Link>
        )}
      </div>
    </nav>
  );
}

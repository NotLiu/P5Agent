import { Link, useLocation, useNavigate } from "react-router-dom";
import { Brush, Home, Pencil, LayoutDashboard, LogIn, LogOut, User } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";

export default function Navbar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Always land on a fresh, empty sketch page when the Sketch link is clicked —
  // even when already on /sketch (where a plain <Link> would be a no-op). The
  // changing `freshKey` remounts SketchPage (see SketchRoute in App.tsx).
  const handleSketchClick = (e: React.MouseEvent) => {
    e.preventDefault();
    navigate("/sketch", { state: { freshKey: Date.now() } });
  };

  const linkClass = (path: string) =>
    `flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      location.pathname === path
        ? "bg-panel2 text-accent"
        : "text-slate-400 hover:text-slate-200 hover:bg-panel2/50"
    }`;

  return (
    <nav data-component="Navbar" className="flex items-center justify-between border-b border-edge bg-panel px-4 py-2.5">
      <div className="flex items-center gap-4">
        <Link to="/" className="flex items-center gap-2">
          <Brush size={20} className="text-accent" />
          <span className="text-lg font-semibold text-slate-100">P5Agent</span>
        </Link>

        <div className="flex items-center gap-1">
          <Link to="/" className={linkClass("/")}>
            <Home size={15} />
            <span>Home</span>
          </Link>
          <Link to="/sketch" onClick={handleSketchClick} className={linkClass("/sketch")}>
            <Pencil size={15} />
            <span>Sketch</span>
          </Link>
          {user && (
            <Link to={`/dashboard/${user.username}`} className={linkClass(`/dashboard/${user.username}`)}>
              <LayoutDashboard size={15} />
              <span>Dashboard</span>
            </Link>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {user ? (
          <>
            <Link
              to={`/dashboard/${user.username}`}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-slate-100 transition"
            >
              <User size={15} />
              <span>{user.display_name || user.username}</span>
            </Link>
            <button
              onClick={logout}
              className="flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200 hover:border-red-500/50 transition"
            >
              <LogOut size={15} />
              <span>Logout</span>
            </button>
          </>
        ) : (
          <Link
            to="/login"
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-ink transition hover:brightness-110"
          >
            <LogIn size={15} />
            <span>Login</span>
          </Link>
        )}
      </div>
    </nav>
  );
}

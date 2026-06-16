import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogIn, UserPlus } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";

export default function LoginPage() {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const { login, register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (isRegister) {
        await register(email, username, password, displayName);
        navigate(`/dashboard/${username}`);
      } else {
        await login(email, password);
        navigate("/sketch");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-component="LoginPage" className="mx-auto flex max-w-md flex-col gap-6 px-4 py-16">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-slate-100">
          {isRegister ? "Create Account" : "Welcome Back"}
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {isRegister
            ? "Sign up to save your sketch history"
            : "Log in to access your dashboard"}
        </p>
      </div>

      {/* Toggle */}
      <div className="flex rounded-lg border border-edge bg-ink p-0.5 text-sm">
        <button
          onClick={() => setIsRegister(false)}
          className={`flex-1 rounded-md px-3 py-2 font-medium transition ${
            !isRegister ? "bg-panel2 text-accent" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          Login
        </button>
        <button
          onClick={() => setIsRegister(true)}
          className={`flex-1 rounded-md px-3 py-2 font-medium transition ${
            isRegister ? "bg-panel2 text-accent" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          Register
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-slate-400">Email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-accent/50 focus:outline-none"
            placeholder="you@example.com"
          />
        </div>

        {isRegister && (
          <>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-slate-400">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-accent/50 focus:outline-none"
                placeholder="your-username"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-slate-400">Display Name (optional)</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-accent/50 focus:outline-none"
                placeholder="How you'd like to be shown"
              />
            </div>
          </>
        )}

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-slate-400">Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            className="rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-accent/50 focus:outline-none"
            placeholder="••••••••"
          />
        </div>

        {error && (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="mt-2 flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-ink transition hover:brightness-110 disabled:opacity-50"
        >
          {isRegister ? <UserPlus size={16} /> : <LogIn size={16} />}
          {loading ? "Please wait..." : isRegister ? "Create Account" : "Log In"}
        </button>
      </form>
    </div>
  );
}

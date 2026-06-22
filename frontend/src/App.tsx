import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import Navbar from "./components/Navbar";
import HomePage from "./pages/HomePage";
import SketchPage from "./pages/SketchPage";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import SketchDetailPage from "./pages/SketchDetailPage";

/**
 * Remount SketchPage whenever the navbar "Sketch" link is activated — even when
 * already on /sketch — so it always lands on a clean, empty sketch page. The
 * Navbar navigates with a fresh `freshKey` in location state; keying on it
 * forces a remount (which resets the run hook to INITIAL_STATE). A plain in-place
 * <Link> to the current route would otherwise be a no-op and leave stale state.
 */
function SketchRoute() {
  const location = useLocation();
  const freshKey = (location.state as { freshKey?: number } | null)?.freshKey;
  return <SketchPage key={freshKey ?? "sketch"} />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="flex h-screen flex-col">
          <Navbar />
          <main className="min-h-0 flex-1 overflow-auto">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/sketch" element={<SketchRoute />} />
              <Route path="/sketch/:sketchId" element={<SketchDetailPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/dashboard/:username" element={<DashboardPage />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
}

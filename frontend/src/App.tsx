import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import Navbar from "./components/Navbar";
import HomePage from "./pages/HomePage";
import SketchPage from "./pages/SketchPage";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import SketchDetailPage from "./pages/SketchDetailPage";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="flex h-screen flex-col">
          <Navbar />
          <main className="min-h-0 flex-1 overflow-auto">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/sketch" element={<SketchPage />} />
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

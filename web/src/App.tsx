import { Navigate, Route, Routes } from "react-router-dom";
import FirebaseLoginGate from "./components/FirebaseLoginGate";
import Dashboard from "./components/Dashboard";
import AdminPanel from "./components/AdminPanel";

export default function App() {
  return (
    <FirebaseLoginGate>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/admin" element={<AdminPanel />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </FirebaseLoginGate>
  );
}

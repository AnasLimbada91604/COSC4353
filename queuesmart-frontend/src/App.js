import { useState } from "react";
import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import "./App.css";
import { clearToken, getRole, getToken } from "./api";
import AdminDashboard from "./pages/AdminDashboard";
import UserDashboard from "./pages/UserDashboard";
import JoinQueue from "./pages/JoinQueue";
import History from "./pages/History";
import Login from "./pages/Login";
import Profile from "./pages/Profile";
import QueueStatus from "./pages/QueueStatus";
import Register from "./pages/Register";
import QueueManagment from "./pages/QueueManagement";
import Reports from "./pages/Reports";
import ServiceManagement from "./pages/ServiceManagement";

const guestLinks = [
  ["/login", "Login"],
  ["/register", "Register"],
];

const userLinks = [
  ["/dashboard", "Dashboard"],
  ["/join", "Join Queue"],
  ["/queue-status", "Queue Status"],
  ["/history", "History"],
  ["/profile", "Profile"],
];

const adminLinks = [
  ["/admin", "Admin Dashboard"],
  ["/queue-management", "Queue Management"],
  ["/service-management", "Service Management"],
  ["/reports", "Reports"],
];

function RequireRole({ allow, children }) {
  const role = getRole();
  if (!role) return <Navigate to="/login" replace />;
  if (allow && role !== allow) {
    return <Navigate to={role === "admin" ? "/admin" : "/dashboard"} replace />;
  }
  return children;
}

function Home() {
  const role = getRole();
  if (role === "admin") return <Navigate to="/admin" replace />;
  if (role === "user") return <Navigate to="/dashboard" replace />;
  return <Navigate to="/login" replace />;
}

function Shell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [, refreshSession] = useState(0);
  const role = getRole();
  const links = role === "admin" ? adminLinks : role === "user" ? userLinks : guestLinks;

  function logOut() {
    clearToken();
    refreshSession((version) => version + 1);
    if (location.pathname !== "/login") {
      navigate("/login");
    }
  }

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-name">QueueSmart</span>
            <span className="brand-note">Campus service lines</span>
          </div>
          <nav>
          {links.map(([to, label]) => (
            <NavLink key={to} to={to}>
              {label}
            </NavLink>
          ))}
          {getToken() && (
            <button type="button" onClick={logOut}>
              Log out
            </button>
          )}
          </nav>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/admin" element={<RequireRole allow="admin"><AdminDashboard /></RequireRole>} />
        <Route path="/queue-management" element={<RequireRole allow="admin"><QueueManagment /></RequireRole>} />
        <Route path="/service-management" element={<RequireRole allow="admin"><ServiceManagement /></RequireRole>} />
        <Route path="/reports" element={<RequireRole allow="admin"><Reports /></RequireRole>} />
        <Route path="/dashboard" element={<RequireRole allow="user"><UserDashboard /></RequireRole>} />
        <Route path="/join" element={<RequireRole allow="user"><JoinQueue /></RequireRole>} />
        <Route path="/queue-status" element={<RequireRole allow="user"><QueueStatus /></RequireRole>} />
        <Route path="/history" element={<RequireRole allow="user"><History /></RequireRole>} />
        <Route path="/profile" element={<RequireRole allow="user"><Profile /></RequireRole>} />
      </Routes>
    </>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Shell />
    </BrowserRouter>
  );
}

export default App;

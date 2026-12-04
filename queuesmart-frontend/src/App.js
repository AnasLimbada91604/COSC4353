import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
} from "react-router-dom";
import "./App.css";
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

function App() {
  return (
    <BrowserRouter>
      <nav>
        <NavLink to="/login">Login</NavLink>
        <NavLink to="/register">Register</NavLink>
        <NavLink to="/admin">Admin Dashboard</NavLink>
        <NavLink to="/dashboard">User Dashboard</NavLink>
        <NavLink to="/join">Join Queue</NavLink>
        <NavLink to="/queue-status">Queue Status</NavLink>
        <NavLink to="/history">History</NavLink>
        <NavLink to="/profile">Profile</NavLink>
        <NavLink to="/queue-management">Queue Management</NavLink>
        <NavLink to="/service-management">Service Management</NavLink>
      </nav>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/dashboard" element={<UserDashboard />} />
        <Route path="/join" element={<JoinQueue />} />
        <Route path="/queue-status" element={<QueueStatus />} />
        <Route path="/history" element={<History />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/queue-management" element={<QueueManagment />} />
        <Route path="/service-management" element={<ServiceManagement />} />
        <Route path="/reports" element={<Reports />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;

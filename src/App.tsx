import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "./context/ThemeContext.tsx";
import { AuthProvider } from "./context/AuthProvider";
import { NotificationsProvider } from "./context/NotificationsContext.tsx";
import Login from "./Pages/Auth/Login.tsx";
import Signup from "./Pages/Auth/Signup.tsx";
import AccountEmailPage from "./Pages/Auth/AccountEmailPage";
import ResetPassword from "./Pages/Auth/ResetPassword";
import Dashboard from "./Pages/Customer/Dashboard.tsx";
import BrowseFreelancers from "./Pages/Customer/BrowseFreelancers.tsx";
import Profile from "./Pages/Customer/Profile.tsx";
import MyBookings from "./Pages/Customer/MyBookings.tsx";
import EditProfile from "./Pages/EditProfile.tsx";
import Settings from "./Pages/Settings.tsx";
import BookingRequests from "./Pages/Freelancer/BookingRequests.tsx";
import Earnings from "./Pages/Freelancer/Earnings.tsx";

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <NotificationsProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/services" element={<BrowseFreelancers />} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<AccountEmailPage kind="reset" />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/profile/edit" element={<EditProfile />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/freelancer/bookings" element={<BookingRequests />} />
              <Route path="/freelancer/earnings" element={<Earnings />} />
              <Route path="/bookings" element={<MyBookings />} />
            </Routes>
          </BrowserRouter>
        </NotificationsProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import useAuthStore from './store/authStore';
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import AccessRestricted from './pages/AccessRestricted';

// Route-level code splitting keeps pages out of the initial JavaScript bundle.
const Home = lazy(() => import('./pages/Home'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const Products = lazy(() => import('./pages/Products'));
const ProductDetail = lazy(() => import('./pages/ProductDetail'));
const Cart = lazy(() => import('./pages/Cart'));
const Orders = lazy(() => import('./pages/Orders'));
const SellerDashboard = lazy(() => import('./pages/SellerDashboard'));
const SellerOrders = lazy(() => import('./pages/SellerOrders'));
const AddProduct = lazy(() => import('./pages/AddProduct'));
const EditProduct = lazy(() => import('./pages/EditProduct'));
const AdminLogin = lazy(() => import('./pages/AdminLogin'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminSecurity = lazy(() => import('./pages/AdminSecurity'));
const SellerCommunity = lazy(() => import('./pages/SellerCommunity'));
const BuyerCommunity = lazy(() => import('./pages/BuyerCommunity'));

const ProtectedRoute = ({ children, requireSeller = false, requireAdmin = false }) => {
  const { isAuthenticated, user } = useAuthStore();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (requireSeller && user?.role !== 'seller') return <Navigate to="/" replace />;
  if (requireAdmin && (user?.role !== 'admin' || !sessionStorage.getItem('admin-session-token'))) return <Navigate to="/admin/login" replace />;
  return children;
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
  },
});

function RouteLoading() {
  return (
    <div role="status" aria-live="polite" style={{ minHeight: '35vh', display: 'grid', placeItems: 'center' }}>
      <span>Loading…</span>
    </div>
  );
}

function AppFrame() {
  const location = useLocation();
  const restricted = location.pathname === '/access-restricted';
  return (
        <div className={restricted ? 'app restricted-app' : 'app'}>
          {!restricted && <Navbar />}
          <main className={restricted ? 'restricted-main' : 'main-content'}>
            <Suspense fallback={<RouteLoading />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/products" element={<Products />} />
                <Route path="/product/:id" element={<ProductDetail />} />
                <Route path="/cart" element={<ProtectedRoute><Cart /></ProtectedRoute>} />
                <Route path="/orders" element={<ProtectedRoute><Orders /></ProtectedRoute>} />
                <Route path="/community" element={<ProtectedRoute><BuyerCommunity /></ProtectedRoute>} />
                <Route path="/seller/dashboard" element={<ProtectedRoute requireSeller><SellerDashboard /></ProtectedRoute>} />
                <Route path="/seller/orders" element={<ProtectedRoute requireSeller><SellerOrders /></ProtectedRoute>} />
                <Route path="/seller/edit-product/:id" element={<ProtectedRoute requireSeller><EditProduct /></ProtectedRoute>} />
                <Route path="/seller/add-product" element={<ProtectedRoute requireSeller><AddProduct /></ProtectedRoute>} />
                <Route path="/seller/community" element={<ProtectedRoute requireSeller><SellerCommunity /></ProtectedRoute>} />
                <Route path="/access-restricted" element={<AccessRestricted />} />
                <Route path="/admin/login" element={<AdminLogin />} />
                <Route path="/admin/dashboard" element={<ProtectedRoute requireAdmin><AdminDashboard /></ProtectedRoute>} />
                <Route path="/admin/security" element={<ProtectedRoute requireAdmin><AdminSecurity /></ProtectedRoute>} />
                <Route path="*" element={<div>404 - Page Not Found</div>} />
              </Routes>
            </Suspense>
          </main>
          {!restricted && <Footer />}
        </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router><AppFrame /></Router>
    </QueryClientProvider>
  );
}

export default App;

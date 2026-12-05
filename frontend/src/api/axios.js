import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Attach JWT to every outgoing request
api.interceptors.request.use(
  (config) => {
    const isAdminRoute = window.location.pathname.startsWith('/admin');
    const token = isAdminRoute ? sessionStorage.getItem('admin-session-token') : localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Handle 401 responses — clear local state and redirect to login.
// Note: we don't call api.post('/auth/logout') here because the server
// already rejected the token (expired/invalid), so blacklisting it is
// unnecessary. We just clean up client-side state.
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'IP_BLOCKED') {
      try { sessionStorage.setItem('securecommerce-ip-block', JSON.stringify(error.response.data.block || {})); } catch { /* storage may be disabled */ }
      if (window.location.pathname !== '/access-restricted') window.location.assign('/access-restricted');
    }
    if (error.response?.status === 401) {
      // Avoid redirect loop if already on a login page
      const isLoginPage = window.location.pathname.includes('/login') ||
                          window.location.pathname.includes('/admin');
      localStorage.removeItem('token');
      sessionStorage.removeItem('admin-session-token');
      localStorage.removeItem('user');
      if (!isLoginPage) window.location.href = window.location.pathname.startsWith('/admin') ? '/admin/login' : '/login';
    }
    return Promise.reject(error);
  }
);

export default api;

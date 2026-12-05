import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import api from '../api/axios';

const useAuthStore = create(
  persist(
    (set) => ({
      user: null,
      token: null,
      isAuthenticated: false,

      login: async (credentials, role = 'user') => {
        try {
          const endpoint = role === 'seller' ? '/auth/seller/login' : '/auth/login';
          const response = await api.post(endpoint, credentials);
          const { token, user } = response.data;
          
          localStorage.setItem('token', token);
          set({ user, token, isAuthenticated: true });
          
          return { success: true };
        } catch (error) {
          console.error('Login error:', {
            status: error.response?.status,
            data: error.response?.data,
            message: error.message
          });
          
          let errorMessage = 'Login failed';
          if (error.response?.data?.error) {
            errorMessage = error.response.data.error;
          } else if (error.response?.data?.message) {
            errorMessage = error.response.data.message;
          } else if (error.message) {
            errorMessage = error.message;
          }
          
          return { success: false, error: errorMessage };
        }
      },

      register: async (userData, role = 'user') => {
        try {
          const endpoint = role === 'seller' ? '/auth/seller/register' : '/auth/register';
          const response = await api.post(endpoint, userData);
          const { token, user } = response.data;
          
          localStorage.setItem('token', token);
          set({ user, token, isAuthenticated: true });
          
          return { success: true };
        } catch (error) {
          console.error('Register error:', {
            status: error.response?.status,
            data: error.response?.data,
            message: error.message
          });
          
          let errorMessage = 'Registration failed';
          if (error.response?.data?.error) {
            errorMessage = error.response.data.error;
          } else if (error.response?.data?.message) {
            errorMessage = error.response.data.message;
          } else if (error.message) {
            errorMessage = error.message;
          }
          
          return { success: false, error: errorMessage };
        }
      },

      // Direct auth setter for admin login (which handles its own API call)
      setAuth: (token, user) => {
        if (user?.role === 'admin') {
          localStorage.removeItem('token');
          sessionStorage.setItem('admin-session-token', token);
        } else {
          localStorage.setItem('token', token);
        }
        set({ user, token, isAuthenticated: true });
      },

      logout: async () => {
        // Call the server logout endpoint FIRST so the JWT gets blacklisted.
        // Without this the token remains valid server-side for its full 7-day
        // lifetime even after the user clicks "Logout" — defeating revocation.
        try {
          const isAdmin = useAuthStore.getState().user?.role === 'admin';
          const token = isAdmin ? sessionStorage.getItem('admin-session-token') : localStorage.getItem('token');
          if (token) await api.post(isAdmin ? '/admin/logout' : '/auth/logout');
        } catch (_err) {
          // If the server call fails (e.g. already expired, network error)
          // we still clear local state so the user is logged out on the client.
        } finally {
          localStorage.removeItem('token');
          sessionStorage.removeItem('admin-session-token');
          localStorage.removeItem('user');
          set({ user: null, token: null, isAuthenticated: false });
        }
      },

      checkAuth: async () => {
        const token = localStorage.getItem('token');
        if (!token) {
          set({ user: null, token: null, isAuthenticated: false });
          return false;
        }

        try {
          const response = await api.get('/auth/me');
          set({ user: response.data.user, token, isAuthenticated: true });
          return true;
        } catch (error) {
          set({ user: null, token: null, isAuthenticated: false });
          localStorage.removeItem('token');
          return false;
        }
      },
    }),
    {
      name: 'auth-storage',
      partialize: (state) => state.user?.role === 'admin'
        ? { user: null, token: null, isAuthenticated: false }
        : { user: state.user, token: state.token, isAuthenticated: state.isAuthenticated },
    }
  )
);

export default useAuthStore;

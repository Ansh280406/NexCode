import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
  headers: {
    'Content-Type': 'application/json'
  },
  timeout: 30000,
  withCredentials: true
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      window.dispatchEvent(new Event('nexcode:unauthorized'));
    }
    return Promise.reject(error);
  }
);

export function getApiError(error, fallback = 'Something went wrong') {
  const apiError = error.response?.data?.error;
  return (
    (typeof apiError === 'string' ? apiError : apiError?.message) ||
    error.message ||
    fallback
  );
}

export default api;

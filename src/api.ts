import axios from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'https://api.openr.ir';
export const api = axios.create({ baseURL, headers: { 'Content-Type': 'application/json' }, timeout: 60000 });

let accessToken = localStorage.getItem('openr_access_token');
let refreshToken = localStorage.getItem('openr_refresh_token');
let refreshing: Promise<string | null> | null = null;

export function saveTokens(access: string, refresh: string) {
  accessToken = access; refreshToken = refresh;
  localStorage.setItem('openr_access_token', access);
  localStorage.setItem('openr_refresh_token', refresh);
}
export function clearTokens() {
  accessToken = null; refreshToken = null;
  localStorage.removeItem('openr_access_token'); localStorage.removeItem('openr_refresh_token');
}
export function hasSession() { return Boolean(accessToken); }

api.interceptors.request.use(config => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});
api.interceptors.response.use(response => response, async error => {
  const original = error.config;
  if (error.response?.status === 401 && refreshToken && !original?._retried && !String(original?.url).includes('/api/auth/')) {
    original._retried = true;
    refreshing ??= axios.post(`${baseURL}/api/auth/refresh`, { refreshToken }).then(({ data }) => {
      saveTokens(data.accessToken, data.refreshToken); return data.accessToken as string;
    }).catch(() => { clearTokens(); return null; }).finally(() => { refreshing = null; });
    const token = await refreshing;
    if (token) { original.headers.Authorization = `Bearer ${token}`; return api(original); }
  }
  return Promise.reject(error);
});

export type Model = { id: string; code: string; displayName: string; providerCode: string; contextWindow?: number; capabilities: string[]; inputPricePerMillion?: number; outputPricePerMillion?: number; currency?: string };
export type Conversation = { id: string; title: string; updatedAtUtc: string; createdAtUtc: string; isArchived: boolean };
export type Message = { id: string; conversationId: string; role: string; content: string; modelId?: string; createdAtUtc: string };
export type Balance = { balance?: number; availableBalance?: number; currency?: string; [key: string]: unknown };
export const authApi = {
  login: (email: string, password: string) => api.post('/api/auth/login', { email, password }),
  register: (email: string, displayName: string, password: string) => api.post('/api/auth/register', { email, displayName, password }),
  logout: () => api.post('/api/auth/logout')
};
export const userApi = {
  models: () => api.get<Model[]>('/api/models'),
  conversations: () => api.get<Conversation[]>('/api/chat/conversations/'),
  createConversation: (title: string) => api.post<Conversation>('/api/chat/conversations/', { title }),
  messages: (id: string) => api.get<Message[]>(`/api/chat/conversations/${id}/messages`),
  send: (id: string, content: string, modelId: string) => api.post(`/api/chat/conversations/${id}/messages`, { content, modelId }),
  auto: (prompt: string, authorizedModelIds: string[]) => api.post('/api/ai/auto', { prompt, authorizedModelIds }),
  balance: () => api.get<Balance>('/api/billing/balance')
};
import { isAxiosError } from 'axios';
import { useAuthStore } from '../store/AuthStore';

// 서버가 "로그인 쿠키가 없거나 만료됨(AUTH_REQUIRED)" 또는
// "화면에 보이는 계정과 쿠키의 계정이 다름(AUTH_MISMATCH, 다른 탭에서 다른 계정으로 로그인)"이라고 답한 경우
const SESSION_ERROR_CODES = new Set(['AUTH_REQUIRED', 'AUTH_MISMATCH']);

export const isSessionError = (error: unknown): boolean =>
  isAxiosError(error) && SESSION_ERROR_CODES.has((error.response?.data as { code?: string } | undefined)?.code ?? '');

// 화면의 로그인 정보를 지우고 로그인 화면으로. 다시 로그인하면 보던 페이지로 돌아온다 (Login.tsx 의 redirectPath).
export const resetLoginAndGoToLogin = () => {
  useAuthStore.getState().clearAuth();
  if (window.location.pathname === '/login') return;
  localStorage.setItem('redirectPath', window.location.pathname + window.location.search);
  window.location.replace('/login');
};

import { restFetcher } from '../queryClient';
import { LoginForm } from '../types/auth';

export const loginAPI = async (data: LoginForm) => {
  const response = await restFetcher({
    method: 'POST',
    path: '/users/login',
    body: data,
  });
  return response;
};

// 서버가 로그인 쿠키를 지운다 (HttpOnly 라 화면 스크립트로는 못 지움)
export const logoutAPI = async () => {
  await restFetcher({ method: 'POST', path: '/users/logout' });
};

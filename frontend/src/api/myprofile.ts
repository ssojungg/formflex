import axios from 'axios';
import { restFetcher } from '../queryClient';

export const getIdAPI = async (id: number) => {
  const response = await restFetcher({
    method: 'GET',
    path: `/users/${id}`,
  });
  return response;
};

// 이름·비밀번호 바꾸기. 서버가 currentPassword(지금 비밀번호)로 본인 확인을 한다.
export type ProfileUpdate = { name?: string; password?: string; currentPassword: string };

export const patchProfileAPI = async (id: number, updates: ProfileUpdate) => {
  const response = await restFetcher({
    method: 'PATCH',
    path: `/users/${id}`,
    body: updates,
  });
  return response;
};

export const patchPasswordAPI = (id: number, password: string, currentPassword: string) =>
  patchProfileAPI(id, { password, currentPassword });

// 서버가 { message } 로 보낸 안내 문구 (예: "현재 비밀번호가 틀렸습니다."). 없으면 undefined.
export const getServerMessage = (error: unknown): string | undefined =>
  axios.isAxiosError(error) ? (error.response?.data as { message?: string } | undefined)?.message : undefined;

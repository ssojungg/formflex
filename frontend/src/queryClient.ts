import { QueryCache, QueryClient } from '@tanstack/react-query';
import axios, { AxiosRequestConfig } from 'axios';
import { isSessionError, resetLoginAndGoToLogin } from './utils/session';

type AnyOBJ = {
  [key: string]: any;
};

export const getClient = new QueryClient({
  // 전역 에러 핸들링
  queryCache: new QueryCache({
    onError: (_, query) => {
      if (query.meta?.errorMessage) console.error(query.meta.errorMessage);
    },
  }),
  defaultOptions: {
    queries: {
      gcTime: 1000 * 60 * 60 * 24, // 24시간
      staleTime: 1000 * 60, // 1분
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
  },
});

// API 는 항상 화면과 같은 주소의 /api 로 부른다. 배포에서는 Vercel(vercel.json)이, 로컬에서는 Vite(vite.config.ts)가
// 실제 API 로 넘겨준다. 그래야 로그인 쿠키가 화면 주소에 붙어서 사파리·시크릿 창에서도 막히지 않는다.
// (예전의 VITE_BASE_URL 은 더 이상 쓰지 않는다)
export const API_BASE = '/api';

export const api = axios.create({
  baseURL: API_BASE,
});

// 로그인이 풀렸으면 로그인 화면으로. 단 페이지를 불러오는 GET 에서만 —
// 저장 같은 요청에서 바로 이동하면 쓰던 내용이 날아가므로, 그때는 에러 메시지만 보여 준다
// (다른 탭에서 다시 로그인하면 쿠키가 같이 쓰여서 그대로 다시 저장할 수 있다).
api.interceptors.response.use(undefined, (error) => {
  if (isSessionError(error) && (error.config?.method ?? 'get').toLowerCase() === 'get') {
    resetLoginAndGoToLogin();
  }
  return Promise.reject(error);
});

export const restFetcher = async ({
  method,
  path,
  body,
  params,
}: {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  body?: AnyOBJ;
  params?: AnyOBJ;
}) => {
  try {
    let url = `${path}`;
    const axiosConfig: AxiosRequestConfig = {
      method,
    };
    if (body) axiosConfig.data = body;
    if (params) {
      const searchParams = new URLSearchParams(params);
      url += `?${searchParams.toString()}`;
    }
    const res = await api(url, axiosConfig);
    return res.data;
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export const QueryKeys = {
  TEST: 'TEST',
  RESULT: 'RESULT',
  SEARCH: 'SEARCH',
};

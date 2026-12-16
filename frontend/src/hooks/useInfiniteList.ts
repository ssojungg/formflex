import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Survey } from '../types/survey';
import { useAuthStore } from '../store/AuthStore';
import { getAllSurveyAPI, getMySurveyAPI, getMyResponseAPI } from '../api/getForm';

type PathType = 'allForm' | 'myForm' | 'myResponse';

const QUERY_FN_MAP = {
  allForm: getAllSurveyAPI,
  myForm: getMySurveyAPI,
  myResponse: getMyResponseAPI,
};

// 검색어를 치다가 이만큼 멈추면 그때 한 번만 서버에 묻는다.
// (한국어는 "ㅋ → 카 → 캎 → 카페 …"처럼 글자를 조합하는 동안 입력값이 계속 바뀌어서,
//  바뀔 때마다 물으면 "카페 신메뉴" 한 번에 요청이 12번 나갔다)
const SEARCH_DELAY_MS = 300;

const useInfiniteList = (path: PathType) => {
  const userId = useAuthStore((state) => state.userId ?? undefined);
  const [searchTerm, setSearchTerm] = useState(''); // 입력칸에 보이는 값 (치는 대로 바로 바뀜)
  const [searchQuery, setSearchQuery] = useState(''); // 서버에 보내는 검색어 (치기를 멈추고 0.3초 뒤에 바뀜)
  const [sort, setSort] = useState('');

  useEffect(() => {
    const next = searchTerm.trim();
    // 다 지웠을 때는 바로 전체 목록으로, 칠 때는 0.3초 동안 더 안 치면 그때 검색
    const timer = setTimeout(() => setSearchQuery(next), next ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const result = useInfiniteQuery({
    queryKey: [`${path}_infinite`, userId, searchQuery, sort],
    queryFn: ({ pageParam }) =>
      QUERY_FN_MAP[path]({
        userId: userId as number,
        currentPage: pageParam as number,
        title: searchQuery,
        sort,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage: any, allPages: any[]) => {
      const currentPage = allPages.length;
      const totalPages = lastPage.totalPages ?? 1;
      return currentPage < totalPages ? currentPage + 1 : undefined;
    },
    enabled: !!userId,
    // 검색어·정렬을 바꿔 새 목록을 받는 동안에는 이전 목록을 그대로 보여 준다 (회색 로딩 화면으로 바꾸지 않음).
    // 단 로그인한 사람이 바뀌었으면 이전 사람의 목록은 보여 주지 않는다.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === userId ? previousData : undefined,
    refetchInterval: path === 'allForm' ? 30_000 : 60_000,
    refetchIntervalInBackground: false,
    // 전역 기본값이 refetchOnMount:false라 stale 상태로 돌아와도 재조회가 안 된다.
    // 목록은 응답수가 실시간으로 바뀌므로 마운트 시 stale이면 다시 불러오게 한다.
    refetchOnMount: true,
  });

  const surveys: Survey[] = (result.data?.pages ?? []).flatMap((page: any) => page.surveys ?? page.sortedList ?? []);

  const totalPages: number = result.data?.pages?.[result.data.pages.length - 1]?.totalPages ?? 0;

  const totalCount: number = result.data?.pages?.[0]?.totalCount ?? surveys.length;

  // 검색 중: 아직 서버에 보내지 않은 입력이 있거나, 이전 목록을 보여 주면서 새 목록을 받는 중
  const isSearching = searchTerm.trim() !== searchQuery || (result.isFetching && result.isPlaceholderData);

  const handleSearchChange = useCallback((term: string) => {
    setSearchTerm(term);
  }, []);

  const handleSortChange = useCallback((newSort: string) => {
    setSort(newSort);
  }, []);

  return {
    surveys,
    totalPages,
    totalCount,
    isPending: result.isPending,
    isFetchingNextPage: result.isFetchingNextPage,
    // 이전 목록을 잠깐 보여 주는 동안에는 "더 불러오기"를 하지 않는다 (새 검색 결과의 다음 쪽과 섞이지 않게)
    hasNextPage: (result.hasNextPage ?? false) && !result.isPlaceholderData,
    fetchNextPage: result.fetchNextPage,
    isSearching,
    searchTerm,
    setSearchTerm,
    handleSearchChange,
    handleSortChange,
  };
};

export default useInfiniteList;

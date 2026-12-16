import { useEffect, useState } from 'react';
import ReactGA from 'react-ga4';
import { useLocation } from 'react-router-dom';

// URL 변경을 감지하는 컴포넌트
const RouteChangeTracker = () => {
  const location = useLocation();
  const [initialized, setInitialized] = useState<boolean>(false);

  useEffect(() => {
    // GA ID가 없는 빌드(부하 테스트용 프리뷰 등)에서 initialize 가 throw 해 앱 전체가 죽는 것을 막는다.
    if (import.meta.env.PROD && import.meta.env.VITE_APP_GOOGLE_ANALYTICS) {
      ReactGA.initialize(import.meta.env.VITE_APP_GOOGLE_ANALYTICS);
      setInitialized(true);
    }
  }, []);

  useEffect(() => {
    if (initialized) {
      const pagePath = location.pathname + location.search;
      ReactGA.set({ page: pagePath });
      ReactGA.send('pageview');
    }
  }, [initialized, location]);
};
export default RouteChangeTracker;

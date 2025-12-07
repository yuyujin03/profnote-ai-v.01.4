import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom'; // 1. 라우터 추가
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; // 2. 쿼리 추가
import App from './App';

// 3. QueryClient 인스턴스 생성
const queryClient = new QueryClient();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    {/* 4. QueryClientProvider와 BrowserRouter로 App 감싸기 */}
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
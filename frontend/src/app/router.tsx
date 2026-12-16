import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { Layout } from './Layout';
import { OverviewPage } from '@/pages/OverviewPage';
import { RiskListPage } from '@/pages/RiskListPage';
import { StoresPage } from '@/pages/StoresPage';
import { StoreDetailPage } from '@/pages/StoreDetailPage';
import { ProductDetailPage } from '@/pages/ProductDetailPage';
import { MonitoringPage } from '@/pages/MonitoringPage';
import { AboutPage } from '@/pages/AboutPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'risks', element: <RiskListPage /> },
      { path: 'stores', element: <StoresPage /> },
      { path: 'stores/:storeId', element: <StoreDetailPage /> },
      { path: 'stores/:storeId/products/:productId', element: <ProductDetailPage /> },
      { path: 'monitoring', element: <MonitoringPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const routerFuture = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;
export const createRouter = () => createBrowserRouter(routes, { future: routerFuture });

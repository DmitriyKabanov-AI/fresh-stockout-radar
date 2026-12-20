import { lazy } from 'react';
import { Link, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import { Message, buttonClass } from '../components/ui';
import { Layout } from './Layout';

const Overview = lazy(() => import('../pages/Overview'));
const Analytics = lazy(() => import('../pages/Analytics'));
const Forecast = lazy(() => import('../pages/Forecast'));
const Models = lazy(() => import('../pages/Models'));

function Legacy({ to, anchor }: { to: string; anchor: string }) {
  const loc = useLocation();
  return <Navigate replace to={to+loc.search+(loc.hash || '#'+anchor)}/>;
}
export function App() {
  return <Routes>
    <Route element={<Layout />}>
      <Route index element={<Overview />} />
      <Route path="analytics" element={<Analytics />} />
      <Route path="forecast" element={<Forecast />} />
      <Route path="models" element={<Models />} />
      <Route path="risks" element={<Legacy to="/analytics" anchor="positions"/>}/>
      <Route path="stores" element={<Legacy to="/analytics" anchor="store-analytics"/>}/>
      <Route path="products" element={<Legacy to="/analytics" anchor="product-analytics"/>}/>
      <Route path="data" element={<Legacy to="/models" anchor="spark"/>}/>
      <Route path="*" element={<Message title="Такой страницы нет" action={<Link to="/" className={buttonClass('primary')}>На главную</Link>} />} />
    </Route>
  </Routes>;
}

import { lazy } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { Message, buttonClass } from '../components/ui';
import { Layout } from './Layout';

const Today = lazy(() => import('../pages/Today'));
const Risks = lazy(() => import('../pages/Risks'));
const Stores = lazy(() => import('../pages/Stores'));
const Products = lazy(() => import('../pages/Products'));
const Models = lazy(() => import('../pages/Models'));
const Data = lazy(() => import('../pages/Data'));

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Today />} />
        <Route path="risks" element={<Risks />} />
        <Route path="stores" element={<Stores />} />
        <Route path="products" element={<Products />} />
        <Route path="models" element={<Models />} />
        <Route path="data" element={<Data />} />
        <Route path="*" element={<Message title="Такой страницы нет" action={<Link to="/" className={buttonClass('primary')}>На главную</Link>} />} />
      </Route>
    </Routes>
  );
}

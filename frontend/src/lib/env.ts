const raw = import.meta.env;

/** Base URL of FastAPI. Default "/api" works behind nginx and the Vite dev proxy. */
export const API_URL: string = (raw.VITE_API_URL ?? '/api').replace(/\/+$/, '');
export const USE_MOCKS: boolean = String(raw.VITE_USE_MOCKS ?? 'false').toLowerCase() === 'true';

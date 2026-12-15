import {defineConfig} from 'vite'; import react from '@vitejs/plugin-react';
export default defineConfig({plugins:[react()],server:{proxy:{'/api':{target:process.env.RADAR_DEV_API_URL||'http://10.11.10.204:18471',rewrite:p=>p.replace(/^\/api/,'')}}}})

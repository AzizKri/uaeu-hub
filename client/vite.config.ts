import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const apiTarget = (env.VITE_API_PROXY_TARGET || 'http://localhost:8787').replace(/\/+$/, '');

    return {
        plugins: [react()],
        server: {
            proxy: {
                '/api': {
                    target: apiTarget,
                    changeOrigin: true,
                    rewrite: (path) => path.replace(/^\/api/, ''),
                    headers: {
                        origin: apiTarget,
                        'sec-fetch-site': 'same-origin',
                    },
                },
            },
        },
    };
});

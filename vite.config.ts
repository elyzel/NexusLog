import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => ({
  server: { watch: { ignored: ['**/.cache/**', '**/.pnpm-store/**'] } },
  optimizeDeps: { include: [
    'papaparse', 'jsonc-parser', '@js-temporal/polyfill',
    'echarts/charts', 'echarts/components', 'echarts/core', 'echarts/renderers',
  ] },
  build: { rollupOptions: { output: {
    manualChunks(id) {
      if (id.includes('/node_modules/zrender/')) return 'chart-renderer'
    },
  } } },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'nexuslog-content-security-policy',
      transformIndexHtml(html: string) {
        const connect = command === 'serve' ? "'self'" : "'none'"
        const policy = [
          "default-src 'none'",
          `script-src 'self'${command === 'serve' ? " 'unsafe-inline'" : ''}`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self'",
          "worker-src 'self'",
          `connect-src ${connect}`,
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ')

        return html.replace('<!-- content-security-policy -->',
          `<meta http-equiv="Content-Security-Policy" content="${policy}" />`)
      },
    },
  ],
}))

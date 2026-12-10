import { defineConfig } from 'vite';
import { egoPreview, egoServer } from './dev/ego-preview.mjs';

export default defineConfig(({ command, mode }) => ({
  ...(command === 'serve' && mode === 'ego' ? { server: egoServer, plugins: [egoPreview()] } : {}),
  ...(command === 'serve' && mode === 'ab' ? {
    server: { host: '127.0.0.1', port: 4184, strictPort: true,
      watch: { ignored: ['**/dist/**', '**/artifacts/**'] } },
  } : {}),
  base: './',
  build: {
    rolldownOptions: {
      onLog(level, log, handler) {
        // This entry is a client-only Electron renderer. Upstream Ant/rc
        // 'use client' annotations are only meaningful to RSC hosts.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('"use client"') &&
            /node_modules/.test(log.id ?? log.loc?.file ?? log.message)) return;
        handler(level, log);
      },
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-runtime', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'antd-components', test: /node_modules[\\/]antd[\\/]/, maxSize: 410000 },
            { name: 'ui-primitives', test: /node_modules[\\/](@rc-component|@ant-design|rc-|@emotion)/, maxSize: 410000 },
          ],
        },
      },
    },
  },
}));

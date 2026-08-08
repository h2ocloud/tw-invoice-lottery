import { defineConfig } from 'vite'

// port 5175：同時開著的 EvenTransit / EvenLift 各佔一個 port，別互搶。
// 模擬器要接的就是這個位址：npx evenhub-simulator http://localhost:5175
export default defineConfig({
  server: { host: true, port: 5175, strictPort: true },
  build: { target: 'esnext' },
})

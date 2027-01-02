import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json'

const licenses=createRequire(resolve(process.cwd(),'package.json'))('./tools/notices.cjs')
export default defineConfig({
  main: {
    plugins: [licenses(),externalizeDepsPlugin({exclude:['music-metadata']}), {
      name: 'lisn-netease',
      generateBundle() {
        const localRequire = createRequire(resolve(process.cwd(), 'package.json'))
        const { code, notices } = localRequire('./tools/netease/build.cjs').buildClient()
        this.emitFile({ type:'asset', fileName:'netease-api.cjs', source:code })
        this.emitFile({ type:'asset', fileName:'NETEASE-NOTICE.txt', source:notices })
      }
    }],
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(__dirname, 'electron/main/index.ts') } }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      rollupOptions: { input: { index: resolve(__dirname, 'electron/preload/index.ts') } }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    publicDir: resolve(__dirname, 'public'),
    plugins: [licenses(),react()],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    build: {
      outDir: 'out/renderer',
      rollupOptions: { input: resolve(__dirname, 'src/index.html') }
    }
  }
})

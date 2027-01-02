import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const root=fileURLToPath(new URL('.',import.meta.url))
const {build,Platform,Arch}=createRequire(import.meta.url)('../node_modules/electron-builder')
const output=path.resolve(process.env.LISN_OUTPUT||path.join(root,'dist','release'))
const config={
 appId:'com.lisn.player',productName:'LISN',electronVersion:'45.6.1',
 ...(process.env.LISN_ELECTRON_DIST?{electronDist:path.resolve(process.env.LISN_ELECTRON_DIST)}:{}),
 directories:{output},files:['**/*'],asar:true,asarUnpack:['flac/**'],
 npmRebuild:false,publish:null,compression:'normal',electronLanguages:['en-US','zh-CN','zh-TW'],
 win:{icon:'icon.ico',artifactName:'LISN-${version}-${arch}.${ext}'},
 nsis:{oneClick:false,allowToChangeInstallationDirectory:true,createDesktopShortcut:true,
    createStartMenuShortcut:true,shortcutName:'聆 LISN',artifactName:'LISN-Setup-${version}.${ext}'},
 portable:{requestExecutionLevel:'user'}
}
await build({projectDir:path.join(root,'dist','app'),config,targets:Platform.WINDOWS.createTarget(['nsis','portable','zip'],Arch.x64),publish:'never'})

import {existsSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const defaults={demo:false,port:42731,io:'native',python:'python',gitPath:'',openbitfun:{enabled:true,autoSync:true}}
let cached
const base=resolve(fileURLToPath(new URL('../',import.meta.url)))
const release=!existsSync(join(base,'server.mjs'))
export function isRelease(){return release}
export function appRoot(){return release?join(base,'app'):base}
export function homeDir(){return process.env.SPECFLOW_HOME?resolve(process.env.SPECFLOW_HOME):base}
export function dataDir(){return join(homeDir(),release?'data':'.local')}
export function configPath(){
  if(process.env.SPECFLOW_CONFIG) return resolve(process.env.SPECFLOW_CONFIG)
  const root=homeDir()
  return [join(root,'config.json'),join(root,'..','config.json')].find(existsSync)||join(root,'config.json')
}
export function config(){
  if(cached) return cached
  const path=configPath()
  let user={}
  if(existsSync(path)) user=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
  return cached={...defaults,...user,openbitfun:{...defaults.openbitfun,...user.openbitfun}}
}

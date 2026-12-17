import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const host = '127.0.0.1'
const defaultPort = 5173
const healthPath = '/__nexuslog_launcher'
const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const portFile = fileURLToPath(new URL('../.cache/nexuslog-launcher-port', import.meta.url))
const projectId = createHash('sha256').update(root.toLowerCase()).digest('hex')
const noOpen = process.argv.includes('--no-open')

function localUrl(port) {
  return `http://${host}:${port}/`
}

async function findRunningUrl() {
  const saved = Number(await readFile(portFile, 'utf8').catch(() => ''))
  const ports = Number.isInteger(saved) && saved >= defaultPort && saved <= 65535
    ? new Set([saved, defaultPort]) : [defaultPort]
  for (const port of ports) {
    const url = localUrl(port)
    try {
      const response = await fetch(new URL(healthPath, url), { redirect: 'error', signal: AbortSignal.timeout(600) })
      if (response.status === 204 && response.headers.get('x-nexuslog-launcher') === projectId) return url
      await response.body?.cancel()
    } catch {
      // A stopped server or an occupied port can both fall through to Vite.
    }
  }
}

function openBrowser(url) {
  return new Promise((resolve) => {
    // Vite can select a different port. Only pass the validated loopback URL to CMD.
    const shell = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '""', url], {
      stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    })
    shell.once('error', () => resolve(false))
    shell.once('exit', (code) => resolve(code === 0))
  })
}

async function startServer() {
  const { build, preview } = await import('vite')
  const cache = dirname(portFile)
  await mkdir(cache, { recursive: true })
  const cacheRoot = await realpath(cache)
  if (cacheRoot !== join(root, '.cache')) throw new Error('A pasta .cache deve ficar dentro do projeto Traceback.')
  const outDir = await mkdtemp(join(cacheRoot, 'nexuslog-site-'))
  const config = { root, configLoader: 'runner', build: { outDir, emptyOutDir: false } }
  process.on('exit', () => {
    try {
      const target = realpathSync(outDir)
      if (target === outDir && dirname(target) === cacheRoot) rmSync(target, { recursive: true, force: true })
    } catch {}
  })
  process.once('SIGINT', () => process.exit(0))
  process.once('SIGTERM', () => process.exit(0))
  console.log('  Preparando o Traceback. Aguarde o endereco Local...')
  await build({ ...config, logLevel: 'warn' })
  const server = await preview({
    ...config,
    preview: { host, port: defaultPort, strictPort: false, open: false },
    plugins: [{
      name: 'nexuslog-local-launcher',
      configurePreviewServer({ middlewares }) {
        middlewares.use(healthPath, (_request, response) => {
          response.writeHead(204, { 'x-nexuslog-launcher': projectId, 'cache-control': 'no-store' })
          response.end()
        })
      },
    }],
  })
  try {
    const address = server.httpServer?.address()
    if (!address || typeof address !== 'object') throw new Error('O servidor não informou a porta local.')
    await writeFile(portFile, String(address.port)).catch(() => {})
    return localUrl(address.port)
  } catch (error) {
    await new Promise((done) => server.httpServer.close(done))
    throw error
  }
}

try {
  const running = await findRunningUrl()
  const url = running ?? await startServer()
  console.log(`\n  Traceback ${running ? 'já está em execução' : 'iniciado'}.`)
  console.log(`  Local: ${url}`)
  if (!running) console.log('  Mantenha esta janela aberta enquanto usa o Traceback.')
  if (!noOpen && !await openBrowser(url)) {
    console.log('  O navegador não abriu automaticamente. Copie o endereço Local acima.')
    if (running) process.exitCode = 2
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}

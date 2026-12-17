import {Console} from 'node:console'
import {openSync, writeSync} from 'node:fs'
import {Writable} from 'node:stream'

const fd = openSync(process.env.SPECFLOW_LAUNCH_LOG, 'a')
const log = new Writable({
  write(chunk, encoding, done) {
    try { writeSync(fd, chunk, 0, chunk.length); done() }
    catch (err) { done(err) }
  }
})
globalThis.console = new Console(log)
console.log(`\n=== ${new Date().toISOString()} SpecFlow startup (PID ${process.pid}) ===`)
process.on('uncaughtExceptionMonitor', err => console.error(err))
process.on('exit', code => console.log(`=== ${new Date().toISOString()} SpecFlow exit (code ${code}) ===`))

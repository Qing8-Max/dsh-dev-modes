import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

/** Evaluate the browser bundle against a tiny React shape and capture its registration. */
function loadClient() {
  let captured = null
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props === null || props === undefined ? {} : props, children }
    },
    useState(initial) {
      return [initial, () => {}]
    },
    useRef(initial) {
      return { current: initial }
    },
    useCallback(fn) {
      return fn
    },
    useEffect() {},
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { captured = definition } } },
    fetch: async () => { throw new Error('unexpected live fetch in component unit test') },
    setInterval, clearInterval, setTimeout, clearTimeout, encodeURIComponent,
    console: { log() {}, error() {} },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  const required = []
  const mod = captured.factory((name) => {
    required.push(name)
    if (name === 'react') return React
    throw new Error('unexpected module ' + name)
  })
  return { definition: captured, mod, required }
}

test('bundle registers the expected module id and only requires react', () => {
  const { definition, required } = loadClient()
  const manifest = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'))
  assert.equal(definition.id, manifest.name)
  assert.equal(definition.id, 'dsh-dev-modes')
  assert.deepEqual(required, ['react'])
})

test('apply keeps session lock and env doctor; moved dock controls are gone', () => {
  const { mod } = loadClient()
  assert.deepEqual(Array.from(mod.inject), ['slots'])
  const registrations = []
  const injections = []
  const ctx = {
    slots: {
      inject(name, callback) { injections.push(name); return callback() },
      register(opts, component) { registrations.push({ opts, component }); return () => {} },
    },
    inject(deps, cb) {
      if (deps.includes('contextMenus')) cb({
        effect(fn) { return fn() },
        contextMenus: { register() { return () => {} } },
      })
    },
  }
  mod.apply(ctx)

  assert.deepEqual(injections, ['conversation.composer.dock', 'conversation.input.dock'])
  assert.equal(registrations.length, 2)
  const legacy = registrations.find(item => item.opts.id === 'dsh-dev-modes')
  const doctor = registrations.find(item => item.opts.id === mod.__internals.ENV_SLOT_ID)
  assert.ok(legacy, 'legacy dev-modes composer control exists')
  assert.equal(legacy.opts.name, 'conversation.composer.dock')
  assert.equal(legacy.opts.order, 4)
  assert.equal(legacy.component.name, 'DevModeSwitch')
  assert.ok(doctor, 'env doctor control exists')
  assert.equal(doctor.opts.name, 'conversation.input.dock')
  assert.equal(doctor.opts.order, 20)
  assert.equal(doctor.component.name, 'EnvDoctorDock')
  for (const movedId of ['dsh-dev-modes-notify', 'subagent-usage-rollup', 'subagent-usage-rollup-dock']) {
    assert.equal(registrations.find(item => item.opts.id === movedId), undefined, movedId + ' must be moved out')
  }
  assert.equal(mod.__internals.RollupView, undefined)
  assert.equal(mod.__internals.NotifySwitch, undefined)
})

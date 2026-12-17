// Tests for desktop/plugin.js. Run with: node --test test/*.test.mjs
//
// The plugin file imports only the three specifiers the desktop loader resolves.
// Node cannot resolve them, so the loader below swaps each import line for a
// test double read from globalThis, then imports the result as a data: module.
import { test, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.TZ = 'America/New_York'

const SOURCE = readFileSync(new URL('../desktop/plugin.js', import.meta.url), 'utf8')

const sdk = { calls: [], queries: [], reply: null }
let effects = []
globalThis.__yaubTest = {
  host: {
    request: (method, params) => {
      sdk.calls.push({ method, params })
      return typeof sdk.reply === 'function' ? sdk.reply() : Promise.resolve(sdk.reply)
    }
  },
  queryClient: { fetchQuery: options => { sdk.queries.push(options); return options.queryFn() } },
  Codicon: 'Codicon',
  DropdownMenuItem: 'DropdownMenuItem',
  SegmentedControl: 'SegmentedControl',
  useEffect: effect => { effects.push(effect) },
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props })
}

const testable = SOURCE
  .replace(/^import \{([^}]*)\} from '@hermes\/plugin-sdk'$/m, 'const {$1} = globalThis.__yaubTest')
  .replace(/^import \{([^}]*)\} from 'react'$/m, 'const {$1} = globalThis.__yaubTest')
  .replace(/^import \{([^}]*)\} from 'react\/jsx-runtime'$/m, 'const {$1} = globalThis.__yaubTest')
const mod = await import('data:text/javascript,' + encodeURIComponent(testable))
const { normalizeUsage, pickWindow, barText, tooltipText, panelModel, resetText, readSettings } = mod
const plugin = mod.default

const flush = () => new Promise(resolve => setImmediate(resolve))

// A ctx double that records what the plugin registers and lets the test fire its timers.
function fakeCtx(stored = {}) {
  const store = new Map(Object.entries(stored))
  const ctx = {
    registered: [],
    intervals: [],
    disposers: [],
    listeners: [],
    register(contribution) {
      const entry = { contribution, live: true }
      ctx.registered.push(entry)
      return () => { entry.live = false }
    },
    setInterval(fn, ms) { const t = { fn, ms, live: true }; ctx.intervals.push(t); return () => { t.live = false } },
    setTimeout(fn, ms) { const t = { fn, ms, once: true, live: true }; ctx.intervals.push(t); return () => { t.live = false } },
    onDispose(fn) { ctx.disposers.push(fn) },
    onEvent(type, fn) { ctx.listeners.push({ type, fn }); return () => {} },
    emit(type) { for (const l of ctx.listeners) if (l.type === type) l.fn({ type }) },
    storage: {
      get: (key, fallback) => (store.has(key) ? store.get(key) : fallback),
      set: (key, value) => store.set(key, value),
      remove: key => store.delete(key)
    },
    live() { return ctx.registered.filter(e => e.live).map(e => e.contribution) },
    // Fires every live repeating timer, or only those of `ms` when given.
    async tick(ms) {
      for (const t of ctx.intervals.filter(t => !t.once && t.live && (ms === undefined || t.ms === ms))) t.fn()
      await flush(); await flush()
    },
    liveIntervals(ms) { return ctx.intervals.filter(t => !t.once && t.live && t.ms === ms) }
  }
  return ctx
}

// Moves the clock to the end of the start window (60 s from `now`) and lets the timers run.
async function pastStart(ctx) {
  mock.timers.setTime(now + 60_000)
  await ctx.tick()
}

// Expands function components (hooks run as the doubles above) into plain element objects.
function render(node) {
  if (Array.isArray(node)) return node.map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props?.children) } }
}

function* walk(node) {
  if (Array.isArray(node)) { for (const n of node) yield* walk(n); return }
  if (!node || typeof node !== 'object') return
  yield node
  yield* walk(node.props.children)
}

const textOf = node => [...walk(node)].flatMap(n => [n.props.children].flat().filter(c => typeof c === 'string')).join('|')

// Renders the menu content and runs its effects as React does on mount. Returns the unmount.
function mountMenu({ type, props }) {
  effects = []
  if (typeof type === 'function') type(props)
  const cleanups = effects.map(effect => effect())
  return () => { for (const cleanup of cleanups) cleanup?.() }
}

const at = iso => Date.parse(iso)
const now = at('2026-12-14T20:00:00Z') // 3:00 PM in New York

// The Claude provider row as the gateway reports it (field names from ProviderUsage / ProviderUsageWindow).
const claudeRow = (session = 32, week = 10, extra = {}) => ({
  slug: 'claude-subscription-directsdk',
  name: 'Claude Subscription',
  authenticated: true,
  usage: {
    windows: [
      { label: 'Current session', used_percent: session, resets_at: '2026-12-14T22:50:00Z', scope: 'account' },
      { label: 'Current week', used_percent: week, resets_at: '2026-12-18T15:00:00Z', scope: 'account' },
      { label: 'Fable week', used_percent: 5, resets_at: '2026-12-18T15:00:00Z', scope: 'model' }
    ]
  },
  ...extra
})

// The same row with the `usage` key left out, as the gateway sends it on a cold or stale cache.
const coldRow = (extra = {}) => {
  const { usage, ...row } = claudeRow()
  return { ...row, ...extra }
}

const codexRow = { slug: 'openai-codex', name: 'OpenAI Codex' }

// Registers the plugin and gives it one good read.
async function afterGoodRead(...rows) {
  const ctx = fakeCtx()
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: rows }
  plugin.register(ctx)
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')
  return ctx
}

// Sends the next gateway answer and returns the item data the user then sees.
async function answer(ctx, ...rows) {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: rows }
  await ctx.tick()
  return ctx.live()[0].data
}

beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['Date'], now })
  sdk.calls = []
  sdk.queries = []
  sdk.reply = null
})

// ---------- normalizeUsage ----------

test('normalizes claude directsdk windows', () => {
  const out = normalizeUsage({ provider: 'claude-subscription-directsdk', providers: [claudeRow()] })
  assert.equal(out.status, 'ok')
  assert.equal(out.providers.length, 1)
  const [p] = out.providers
  assert.equal(p.slug, 'claude-subscription-directsdk')
  assert.equal(p.shortName, 'Claude')
  assert.deepEqual(p.windows.map(w => w.shortName), ['5-hour', 'Weekly', 'Fable weekly'])
  assert.deepEqual(p.windows.map(w => w.label), ['Current session', 'Current week', 'Fable week'])
  assert.equal(p.windows[0].usedPercent, 32)
  assert.equal(p.windows[0].resetsAt, at('2026-12-14T22:50:00Z'))
  assert.equal(new Set(p.windows.map(w => w.id)).size, 3)
})

test('non-claude providers keep their name', () => {
  const row = { slug: 'openai-codex', name: 'OpenAI Codex', usage: { windows: [{ label: 'Current session', used_percent: 4 }] } }
  const out = normalizeUsage({ providers: [row, { ...claudeRow(), slug: 'anthropic' }] })
  assert.deepEqual(out.providers.map(p => p.shortName), ['OpenAI Codex', 'Claude'])
  assert.equal(out.providers[0].windows[0].resetsAt, null)
})

// Oracle: Nous gauge labels in agent/usage_gauges.py ("This week").
test('this week maps to weekly', () => {
  const row = { slug: 'nous', name: 'Nous', usage: { windows: [{ label: 'This week', used_percent: 4 }] } }
  assert.equal(normalizeUsage({ providers: [row] }).providers[0].windows[0].shortName, 'Weekly')
})

test('reads pooled accounts', () => {
  const pooled = {
    slug: 'claude-oauth', name: 'Claude OAuth', authenticated: true,
    usage: {
      windows: [],
      accounts: [
        { id: 'a1', label: 'Work', state: 'ready', windows: [{ label: 'Current session', used_percent: 20 }] },
        { id: 'a2', label: '', state: 'ready', windows: [{ label: 'Current session', used_percent: 70 }] },
        { id: 'a3', label: 'Old', state: 'unknown', windows: [] }
      ]
    }
  }
  const out = normalizeUsage({ providers: [pooled] })
  assert.equal(out.status, 'ok')
  const ws = out.providers[0].windows
  assert.equal(ws.length, 2)
  assert.deepEqual(ws.map(w => w.usedPercent), [20, 70])
  assert.notEqual(ws[0].id, ws[1].id)
  assert.match(ws[0].shortName, /5-hour/)
  assert.match(ws[0].shortName, /Work/)
  assert.match(ws[1].shortName, /Account 2/)
})

test('skips unavailable and unauthenticated rows', () => {
  const out = normalizeUsage({
    providers: [
      { slug: 'nousresearch', name: 'Nous', models: ['x'] },
      { ...claudeRow(), slug: 'claude-a', authenticated: false },
      { slug: 'codex', name: 'Codex', usage: { unavailable: true, windows: [{ label: 'Current session', used_percent: 9 }] } },
      { slug: 'kept', name: 'Kept', usage: { windows: [{ label: 'Current week', used_percent: 1 }] } }
    ]
  })
  assert.deepEqual(out.providers.map(p => p.slug), ['kept'])
})

test('survives malformed payloads', () => {
  const bad = [
    undefined, null, 42, 'x', [], {}, { providers: null }, { providers: 'no' }, { providers: [null, 1, 'x'] },
    { providers: [{ slug: 'a', usage: { windows: 'no' } }] },
    { providers: [{ slug: 'a', usage: { windows: [null, { label: 'Current week' }, { used_percent: 'NaN' }] } }] },
    { providers: [{ slug: 'a', usage: { accounts: [null, { windows: null }, { windows: [{ label: 7, used_percent: 3 }] }] } }] }
  ]
  for (const payload of bad) {
    const out = normalizeUsage(payload)
    assert.ok(Array.isArray(out.providers))
    assert.equal(typeof out.status, 'string')
  }
  const odd = normalizeUsage({ providers: [{ slug: 'a', usage: { accounts: [{ windows: [{ label: 7, used_percent: 3 }] }] } }] })
  assert.equal(odd.providers[0].windows[0].usedPercent, 3)
})

test('empty payload', async () => {
  assert.equal(normalizeUsage({ providers: [] }).status, 'empty')
  sdk.reply = { providers: [{ slug: 'nousresearch', name: 'Nous' }] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '…')
  await pastStart(ctx)
  const [item] = ctx.live()
  assert.equal(item.data.label, 'Usage')
  assert.equal(item.data.detail, '—')
})

test('loading while the gateway fills its usage cache', async () => {
  const filling = { providers: [{ ...claudeRow(), usage: { windows: [] } }] }
  assert.equal(normalizeUsage(filling).status, 'loading')
  sdk.reply = filling
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  const [item] = ctx.live()
  assert.equal(item.data.label, 'Usage')
  assert.match(item.data.title, /loading/i)
})

// Oracle: the gateway's _apply_usage omits the `usage` key on a cold or stale (>15 min) snapshot.
test('cold usage cache with no usage key keeps last good', async () => {
  const cold = { provider: 'claude-subscription-directsdk', providers: [coldRow()] }
  assert.equal('usage' in cold.providers[0], false)

  sdk.reply = cold
  const first = fakeCtx()
  plugin.register(first)
  await first.tick()
  assert.equal(first.live()[0].data.detail, '…')
  await pastStart(first)
  mock.timers.setTime(now)
  assert.equal(first.live()[0].data.label, 'Usage')
  assert.equal(first.live()[0].data.detail, '—')
  assert.equal(first.live()[0].data.title, 'No usage reported yet')

  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  sdk.reply = cold
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')

  // Once that provider is no longer listed, the stale numbers go.
  sdk.reply = { providers: [{ slug: 'nousresearch', name: 'Nous' }] }
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '—')
})

test('cold provider keeps last good next to an on-demand provider', async () => {
  const ctx = await afterGoodRead(claudeRow(32))
  const data = await answer(ctx, coldRow(), { ...codexRow, usage: { on_demand: true } })
  assert.equal(data.label, 'Claude')
  assert.equal(data.detail, '[███░░░░░░░] 32%')
})

test('removed provider goes while a pooled provider never reports', async () => {
  const ctx = await afterGoodRead(claudeRow(32))
  const pooled = { ...codexRow, usage: { windows: [], accounts: [{ state: 'unknown', windows: [] }] } }
  const data = await answer(ctx, pooled)
  assert.equal(data.label, 'Usage')
  assert.equal(data.detail, '…')
})

test('only the providers still listed keep their windows', async () => {
  const codex = { ...codexRow, usage: { windows: [{ label: 'Session', used_percent: 50 }] } }
  const ctx = await afterGoodRead(claudeRow(32), codex)
  const data = await answer(ctx, codexRow)
  assert.equal(data.label, 'OpenAI Codex')
  assert.equal(data.detail, '[█████░░░░░] 50%')
  // Claude listed again but still cold: its old number does not come back.
  assert.equal((await answer(ctx, coldRow(), codexRow)).label, 'OpenAI Codex')
})

// Oracle: the gateway withholds numbers with `unavailable` after a failed refresh, and sends
// `plan_usage` without `usage` when a plan allowance is full or paused.
for (const [name, row] of [
  ['unavailable usage', claudeRow(32, 10, { usage: { unavailable: true } })],
  ['plan_usage without usage', coldRow({ plan_usage: { paused: true } })],
  ['a signed-out row', coldRow({ authenticated: false })]
]) {
  test(`${name} drops last good`, async () => {
    const ctx = await afterGoodRead(claudeRow(32))
    const data = await answer(ctx, row)
    assert.equal(data.label, 'Usage')
    assert.equal(data.detail, '—')
    assert.equal((await answer(ctx, coldRow())).detail, '—')
    sdk.reply = () => Promise.reject(new Error('gateway down'))
    await ctx.tick()
    assert.equal(ctx.live()[0].data.detail, '—')
  })
}

// Oracle: account states in the gateway's _pool_usage_accounts. `unknown` is a stale snapshot,
// `limited` a live cooldown, `unavailable` a dead login. A pool of one sends no `accounts`.
const account = (label, state, used) => ({
  id: `id-${label}`, label, state, windows: used === undefined ? [] : [{ label: 'Session', used_percent: used }]
})
const pool = (...accounts) => ({ ...codexRow, usage: { accounts } })

for (const [name, row, detail] of [
  ['unknown account keeps', pool(account('Work', 'unknown'), account('Home', 'unknown')), '[███░░░░░░░] 32%'],
  ['unavailable account drops', pool(account('Work', 'unavailable'), account('Home', 'unknown')), '[██████░░░░] 60%'],
  ['limited account drops', pool(account('Work', 'limited'), account('Home', 'unknown')), '[██████░░░░] 60%'],
  ['unlisted account drops', pool(account('Home', 'unknown')), '[██████░░░░] 60%'],
  ['pool with no cold account drops', pool(account('Work', 'unavailable'), account('Home', 'limited')), '…'],
  ['pool reduced to one cold account drops', codexRow, '—']
]) {
  test(`${name} its last good windows`, async () => {
    const ctx = await afterGoodRead(pool(account('Work', 'ready', 32), account('Home', 'ready', 60)))
    assert.equal((await answer(ctx, row)).detail, detail)
  })
}

test('kept window goes at its reset time', async () => {
  const ctx = await afterGoodRead(claudeRow(32, 10))
  mock.timers.setTime(at('2026-12-14T22:49:59Z'))
  assert.equal((await answer(ctx, coldRow())).detail, '[███░░░░░░░] 32%')
  mock.timers.setTime(at('2026-12-14T22:50:00Z'))
  assert.equal((await answer(ctx, coldRow())).detail, '[█░░░░░░░░░] 10%')
  mock.timers.setTime(at('2026-12-18T15:00:00Z'))
  assert.equal((await answer(ctx, coldRow())).detail, '—')
})

test('on_demand without windows', async () => {
  const lazy = { providers: [{ slug: 'claude-x', name: 'Claude X', usage: { on_demand: true, windows: [] } }] }
  assert.equal(normalizeUsage(lazy).status, 'on_demand')
  sdk.reply = lazy
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  const [item] = ctx.live()
  assert.equal(item.data.label, 'Usage')
  assert.equal(item.data.title, "Open the model picker to load this provider's usage")
})

// ---------- pickWindow ----------

const two = () => normalizeUsage({
  providers: [
    { slug: 'codex', name: 'Codex', usage: { windows: [{ label: 'Current session', used_percent: 50, resets_at: '2026-12-14T23:00:00Z' }] } },
    claudeRow(32, 60)
  ]
}).providers

test('default is first window of current provider', () => {
  const providers = two()
  assert.equal(pickWindow(providers, undefined, 'claude-subscription-directsdk').label, 'Current session')
  assert.equal(pickWindow(providers, undefined, 'claude-subscription-directsdk').usedPercent, 32)
  assert.equal(pickWindow(providers, undefined, 'something-else').usedPercent, 50)
  assert.equal(pickWindow([], undefined, 'x'), null)
})

test('auto picks highest used', () => {
  assert.equal(pickWindow(two(), 'auto', 'codex').usedPercent, 60)
})

test('auto tie goes to earlier reset', () => {
  const providers = normalizeUsage({
    providers: [{
      slug: 'p', name: 'P', usage: {
        windows: [
          { label: 'Later', used_percent: 80, resets_at: '2026-12-20T00:00:00Z' },
          { label: 'No reset', used_percent: 80 },
          { label: 'Sooner', used_percent: 80, resets_at: '2026-12-15T00:00:00Z' }
        ]
      }
    }]
  }).providers
  assert.equal(pickWindow(providers, 'auto', null).label, 'Sooner')
})

test('saved window choice is used', () => {
  const providers = two()
  const weekly = providers[1].windows[1]
  assert.equal(pickWindow(providers, weekly.id, 'codex'), weekly)
})

test('missing saved choice falls back', async () => {
  assert.equal(pickWindow(two(), 'gone:window', 'claude-subscription-directsdk').usedPercent, 32)
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow()] }
  const ctx = fakeCtx({ window: 'gone:window', mode: 'sideways' })
  plugin.register(ctx)
  await ctx.tick()
  const [item] = ctx.live()
  assert.equal(item.data.detail, '[███░░░░░░░] 32%')
})

// ---------- text helpers ----------

// Oracle: Hermes's contextBar() rounds percent/10 to whole cells of █ then pads with ░.
test('bar text matches contextBar glyphs', () => {
  const w = pct => ({ usedPercent: pct })
  assert.equal(barText(w(32), 'used'), '[███░░░░░░░] 32%')
  assert.equal(barText(w(0), 'used'), '[░░░░░░░░░░] 0%')
  assert.equal(barText(w(100), 'used'), '[██████████] 100%')
  assert.equal(barText(w(5), 'used'), '[█░░░░░░░░░] 5%')
  assert.equal(barText(w(140), 'used'), '[██████████] 100%')
  assert.equal(barText(w(33.6), 'used'), '[███░░░░░░░] 34%')
})

test('left mode text', () => {
  assert.equal(barText({ usedPercent: 32 }, 'left'), '[███████░░░] 68% left')
  assert.equal(barText({ usedPercent: 100 }, 'left'), '[░░░░░░░░░░] 0% left')
})

const claudeWindows = () => normalizeUsage({ providers: [claudeRow()] }).providers[0].windows

test('tooltip text used mode', () => {
  assert.equal(tooltipText(claudeWindows()[0], 'used', now, 'time'), 'Claude · 5-hour window · 32% used · resets 5:50 PM')
})

test('tooltip text left mode', () => {
  assert.equal(tooltipText(claudeWindows()[0], 'left', now, 'time'), 'Claude · 5-hour window · 68% left · resets 5:50 PM')
})

test('tooltip weekday when over 24h', () => {
  assert.equal(tooltipText(claudeWindows()[1], 'used', now, 'time'), 'Claude · Weekly window · 10% used · resets Fri 10:00 AM')
})

// ---------- reset time setting (issue #7) ----------

const minutes = n => now + n * 60_000
const hours = n => minutes(n * 60)
const resetControl = panel => [...walk(panel)].find(n => n.type === 'SegmentedControl' && n.props.options.some(o => o.id === 'relative'))

test('reset time: time form', () => {
  assert.equal(resetText(minutes(30), now, 'time'), 'resets 3:30 PM')
})

test('reset time: relative form', () => {
  assert.equal(resetText(minutes(30), now, 'relative'), 'resets in 30 min')
})

test('reset time: both form', () => {
  assert.equal(resetText(minutes(30), now, 'both'), 'resets 3:30 PM (in 30 min)')
  assert.equal(tooltipText(claudeWindows()[0], 'used', now, 'both'), 'Claude · 5-hour window · 32% used · resets 5:50 PM (in 2 hr 50 min)')
})

test('reset time: both is the default', () => {
  assert.equal(tooltipText(claudeWindows()[0], 'used', now), 'Claude · 5-hour window · 32% used · resets 5:50 PM (in 2 hr 50 min)')
  assert.equal(readSettings({ get: (key, fallback) => fallback }).reset, 'both')
})

test('relative rounding: minutes', () => {
  assert.equal(resetText(minutes(45), now, 'relative'), 'resets in 45 min')
  assert.equal(resetText(minutes(45) + 59_000, now, 'relative'), 'resets in 45 min')
  assert.equal(resetText(minutes(1), now, 'relative'), 'resets in 1 min')
})

test('relative rounding: under a minute', () => {
  assert.equal(resetText(now + 59_000, now, 'relative'), 'resets in <1 min')
  assert.equal(resetText(now, now, 'relative'), 'resets in <1 min')
})

test('relative rounding: hours and minutes', () => {
  assert.equal(resetText(minutes(130), now, 'relative'), 'resets in 2 hr 10 min')
  assert.equal(resetText(hours(2), now, 'relative'), 'resets in 2 hr')
  assert.equal(resetText(hours(24), now, 'relative'), 'resets in 24 hr')
})

test('relative rounding: days', () => {
  assert.equal(resetText(hours(25), now, 'relative'), 'resets in 1 day')
  assert.equal(resetText(hours(80), now, 'relative'), 'resets in 3 days')
  assert.equal(resetText(hours(91), now, 'relative'), 'resets in 4 days')
})

test('reset time: weekday kept in the clock form over a day out', () => {
  // Thu 2:30 PM in New York, 71.5 hours after Mon 3:00 PM.
  const thursday = at('2026-12-17T19:30:00Z')
  assert.equal(resetText(thursday, now, 'both'), 'resets Thu 2:30 PM (in 3 days)')
  assert.equal(resetText(thursday, now, 'time'), 'resets Thu 2:30 PM')
  assert.equal(resetText(thursday, now, 'relative'), 'resets in 3 days')
})

test('reset time: missing reset time in every form', () => {
  const noReset = { ...claudeWindows()[0], resetsAt: null }
  const providers = [{ slug: 'p', shortName: 'Claude', windows: [noReset] }]
  for (const reset of ['time', 'relative', 'both']) {
    assert.equal(tooltipText(noReset, 'used', now, reset), 'Claude · 5-hour window · 32% used')
    assert.equal(panelModel(providers, null, 'used', now, reset).sections[0].rows[0].resetText, '')
  }
})

test('reset time: setting saved and read back', async () => {
  const { ctx, item, unmount, panel } = await openPanel()
  assert.match(textOf(panel()), /32% used · resets 5:50 PM \(in 2 hr 50 min\)/)
  assert.equal(resetControl(panel()).props.value, 'both')
  assert.deepEqual(resetControl(panel()).props.options.map(o => o.label), ['Time', 'Relative', 'Both'])

  resetControl(panel()).props.onChange('relative')
  assert.equal(ctx.storage.get('reset'), 'relative')
  assert.equal(readSettings(ctx.storage).reset, 'relative')
  assert.equal(resetControl(panel()).props.value, 'relative')
  assert.match(textOf(panel()), /32% used · resets in 2 hr 50 min/)

  // The tooltip follows once the menu closes.
  unmount()
  item.data.onMenuOpenChange(false)
  assert.equal(ctx.live()[0].data.title, 'Claude · 5-hour window · 32% used · resets in 2 hr 50 min')

  // A new load reads the saved choice; an unknown value reads as the default.
  assert.equal(readSettings(fakeCtx({ reset: 'time' }).storage).reset, 'time')
  assert.equal(readSettings(fakeCtx({ reset: 'sideways' }).storage).reset, 'both')
})

test('relative time stays current on the 60 s refresh', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow()] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  assert.match(ctx.live()[0].data.title, /\(in 2 hr 50 min\)$/)
  mock.timers.setTime(now + 60_000)
  await ctx.tick(60_000)
  assert.match(ctx.live()[0].data.title, /\(in 2 hr 49 min\)$/)
  assert.equal(ctx.live().length, 1)
})

// ---------- registration ----------

test('registers one data menu item on statusBar.right', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow()] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await flush(); await flush()
  assert.equal(plugin.id, 'yet-another-usage-bar')
  assert.equal(plugin.name, 'Yet Another Usage Bar')
  const live = ctx.live()
  assert.equal(live.length, 1)
  const [c] = live
  assert.equal(c.area, 'statusBar.right')
  assert.equal(c.render, undefined)
  assert.equal(c.data.variant, 'menu')
  assert.equal(c.data.label, 'Claude')
  assert.equal(c.data.detail, '[███░░░░░░░] 32%')
  assert.equal(c.data.menuAlign, 'end')
  assert.equal(typeof c.data.toggleLabel, 'string')
  assert.ok(c.data.menuContent)
  assert.match(c.data.title, /^Claude · 5-hour window · 32% used · resets /)
  assert.ok(ctx.intervals.some(t => !t.once && t.ms === 60_000))
})

test('left mode from storage', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow()] }
  const ctx = fakeCtx({ mode: 'left' })
  plugin.register(ctx)
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[███████░░░] 68% left')
})

test('reregisters when text changes', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  const before = ctx.registered.length
  await ctx.tick()
  assert.equal(ctx.registered.length, before, 'same text must not register again')
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(45)] }
  await ctx.tick()
  assert.equal(ctx.registered.length, before + 1)
  assert.equal(ctx.live().length, 1)
  assert.equal(ctx.live()[0].data.detail, '[█████░░░░░] 45%')
})

test('waits while menu is open', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  const before = ctx.registered.length
  ctx.live()[0].data.onMenuOpenChange(true)
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(70)] }
  await ctx.tick()
  assert.equal(ctx.registered.length, before)
  ctx.live()[0].data.onMenuOpenChange(false)
  assert.equal(ctx.registered.length, before + 1)
  assert.equal(ctx.live().length, 1)
  assert.equal(ctx.live()[0].data.detail, '[███████░░░] 70%')
})

test('menu that unmounts without a close event does not freeze the text', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()

  const open = () => {
    const [item] = ctx.live()
    item.data.onMenuOpenChange(true)
    return mountMenu(item.data.menuContent)
  }

  const unmountBeforeRefresh = open()
  unmountBeforeRefresh()
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(45)] }
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[█████░░░░░] 45%')

  const unmountAfterRefresh = open()
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(70)] }
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[█████░░░░░] 45%')
  unmountAfterRefresh()
  assert.equal(ctx.live().length, 1)
  assert.equal(ctx.live()[0].data.detail, '[███████░░░] 70%')
})

test('gateway error keeps last good', async () => {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  sdk.reply = () => Promise.reject(new Error('gateway down'))
  await ctx.tick()
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')

  const fresh = fakeCtx()
  plugin.register(fresh)
  await fresh.tick()
  assert.equal(fresh.live()[0].data.detail, '…')
  await pastStart(fresh)
  assert.equal(fresh.live()[0].data.label, 'Usage')
  assert.equal(fresh.live()[0].data.detail, '—')
})

test('request that resolves after dispose registers nothing', async () => {
  let resolveRequest
  sdk.reply = () => new Promise(resolve => { resolveRequest = resolve })
  const ctx = fakeCtx()
  plugin.register(ctx)
  assert.equal(ctx.live().length, 1)
  for (const dispose of ctx.disposers) dispose()
  resolveRequest({ provider: 'claude-subscription-directsdk', providers: [claudeRow()] })
  await flush(); await flush()
  assert.equal(ctx.live().length, 0)
})

test('demo flag shows the built-in payload without a gateway read', async () => {
  const ctx = fakeCtx({ demo: true })
  plugin.register(ctx)
  await ctx.tick()
  assert.equal(sdk.calls.length, 0)
  const [item] = ctx.live()
  assert.match(item.data.detail, /^\[[█░]{10}\] \d+%$/)
})

// ---------- popover panel ----------

const codexWithUsage = { ...codexRow, usage: { windows: [{ label: 'Current session', used_percent: 50 }] } }

// Registers with Claude and Codex windows, opens the menu and returns a way to read the panel.
async function openPanel(stored = {}) {
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32), codexWithUsage] }
  const ctx = fakeCtx(stored)
  plugin.register(ctx)
  await ctx.tick()
  const [item] = ctx.live()
  item.data.onMenuOpenChange(true)
  const unmount = mountMenu(item.data.menuContent)
  return { ctx, item, unmount, panel: () => render(item.data.menuContent) }
}

test('panel model lists every provider and window', () => {
  const providers = normalizeUsage({ providers: [claudeRow(32, 10), codexWithUsage] }).providers
  const model = panelModel(providers, null, 'used', now)
  assert.deepEqual(model.sections.map(s => s.shortName), ['Claude', 'OpenAI Codex'])
  assert.deepEqual(model.sections[0].rows.map(r => r.label), ['5-hour', 'Weekly', 'Fable weekly'])
  assert.deepEqual(model.sections[0].rows[0], {
    id: providers[0].windows[0].id, label: '5-hour', barPercent: 32, percentText: '32% used', resetText: 'resets 5:50 PM (in 2 hr 50 min)'
  })
  assert.equal(model.sections[0].rows[1].resetText, 'resets Fri 10:00 AM (in 4 days)')
  assert.equal(model.sections[1].rows[0].resetText, '')
  assert.deepEqual(model.settings.windows.map(w => w.label), [
    'Most used', 'Claude 5-hour', 'Claude Weekly', 'Claude Fable weekly', 'OpenAI Codex 5-hour'
  ])
  assert.equal(model.settings.choice, providers[0].windows[0].id)
  assert.equal(model.settings.mode, 'used')
  assert.equal(model.settings.reset, 'both')

  const left = panelModel(providers, 'auto', 'left', now)
  assert.equal(left.sections[0].rows[0].barPercent, 68)
  assert.equal(left.sections[0].rows[0].percentText, '68% left')
  assert.equal(left.settings.choice, 'auto')
  assert.deepEqual(panelModel([], null, 'used', now).sections, [])
})

test('panel shows the status message when there are no windows', async () => {
  sdk.reply = { providers: [{ slug: 'claude-x', name: 'Claude X', usage: { on_demand: true, windows: [] } }] }
  const ctx = fakeCtx()
  plugin.register(ctx)
  await ctx.tick()
  assert.match(textOf(render(ctx.live()[0].data.menuContent)), /Open the model picker to load this provider's usage/)
  sdk.reply = { providers: [{ slug: 'nousresearch', name: 'Nous' }] }
  await ctx.tick()
  await pastStart(ctx)
  assert.match(textOf(render(ctx.live()[0].data.menuContent)), /No usage reported yet/)
})

test('panel checks the window the bar shows when the saved window is gone', async () => {
  sdk.reply = { provider: 'openai-codex', providers: [claudeRow(32), codexWithUsage] }
  const ctx = fakeCtx({ window: 'gone:window' })
  plugin.register(ctx)
  await ctx.tick()
  const [item] = ctx.live()
  assert.equal(item.data.label, 'OpenAI Codex')
  const checked = [...walk(render(item.data.menuContent))].filter(n => n.type === 'DropdownMenuItem')
    .filter(n => [...walk(n)].some(c => c.type === 'Codicon' && c.props.className !== 'invisible'))
  assert.deepEqual(checked.map(textOf), ['OpenAI Codex 5-hour'])
})

test('toggle persists', async () => {
  const { ctx, item, unmount, panel } = await openPanel()
  const before = ctx.registered.length
  const text = panel => textOf(panel)
  assert.match(text(panel()), /Claude\|5-hour\|32% used · resets 5:50 PM/)
  assert.match(text(panel()), /OpenAI Codex\|5-hour\|50% used/)

  const percentControl = () => [...walk(panel())].find(n => n.type === 'SegmentedControl' && n.props.options.some(o => o.id === 'left'))
  assert.equal(percentControl().props.value, 'used')
  percentControl().props.onChange('left')
  assert.equal(ctx.storage.get('mode'), 'left')
  assert.match(text(panel()), /68% left/)
  assert.equal(percentControl().props.value, 'left')

  // Picking a window: the menu item prevents Radix's close, and the choice is saved.
  const weekly = [...walk(panel())].find(n => n.type === 'DropdownMenuItem' && textOf(n) === 'Claude Weekly')
  let prevented = false
  weekly.props.onSelect({ preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(ctx.storage.get('window'), normalizeUsage({ providers: [claudeRow()] }).providers[0].windows[1].id)
  const checked = [...walk(panel())].filter(n => n.type === 'DropdownMenuItem')
    .filter(n => [...walk(n)].some(c => c.type === 'Codicon' && c.props.className !== 'invisible'))
  assert.deepEqual(checked.map(textOf), ['Claude Weekly'])

  // The open popover never remounts; the bar follows as soon as it closes.
  assert.equal(ctx.registered.length, before)
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')
  unmount()
  item.data.onMenuOpenChange(false)
  assert.equal(ctx.live().length, 1)
  assert.equal(ctx.live()[0].data.detail, '[█████████░] 90% left')
})

test('panel classes have no scroll or height cap', async () => {
  const { panel } = await openPanel()
  const nodes = [...walk(panel())]
  const root = nodes[0]
  const rootClasses = root.props.className.split(/\s+/)
  assert.ok(rootClasses.includes('w-max'))
  assert.ok(rootClasses.includes('min-w-[18rem]'))
  const barNodes = new Set(nodes.filter(n => n.props['data-slot'] === 'usage-bar').flatMap(n => [...walk(n)]))
  assert.equal(barNodes.size, 2 * 4)
  for (const node of nodes) {
    for (const cls of String(node.props.className ?? '').split(/\s+/).filter(Boolean)) {
      assert.doesNotMatch(cls, /^(max-h-|min-h-|overflow-|truncate$|w-\d|w-\[|max-w-)/, cls)
      if (/^h-/.test(cls)) assert.ok(barNodes.has(node), `${cls} outside the bar`)
    }
    assert.equal(node.props.style?.height, undefined)
    assert.equal(node.props.style?.maxHeight, undefined)
    assert.equal(node.props.style?.overflow, undefined)
  }
  // Every text label keeps to one line.
  for (const node of nodes.filter(n => n.type === 'span' || n.type === 'p')) {
    if ([node.props.children].flat().some(c => typeof c === 'string')) {
      assert.match(node.props.className, /whitespace-nowrap|flex/, textOf(node))
    }
  }
})

test('menuClassName matches context meter', async () => {
  const { item } = await openPanel()
  assert.equal(item.data.menuClassName, 'w-auto border-(--ui-stroke-secondary) p-0')
})

// ---------- start reads ----------

const filling = () => ({ provider: 'claude-subscription-directsdk', providers: [{ ...claudeRow(), usage: { windows: [] } }] })

test('reads at once on start', async () => {
  sdk.reply = filling()
  const ctx = fakeCtx()
  plugin.register(ctx)
  assert.equal(sdk.calls.length, 1, 'plugin load reads before any timer fires')
  assert.equal(sdk.queries[0].staleTime, 0)
  await flush(); await flush()

  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  await pastStart(ctx)
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')
  assert.equal(ctx.liveIntervals(5_000).length, 0)

  // A gateway reconnect reads at once, fresh, without waiting for the 60 s tick.
  const calls = sdk.calls.length
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(45)] }
  ctx.emit('gateway.ready')
  assert.equal(sdk.calls.length, calls + 1)
  assert.equal(sdk.queries.at(-1).staleTime, 0)
  await flush(); await flush()
  assert.equal(ctx.live()[0].data.detail, '[█████░░░░░] 45%')
  assert.equal(ctx.liveIntervals(60_000).length, 1)
})

test('retries quickly while windows are empty', async () => {
  sdk.reply = filling()
  const ctx = fakeCtx()
  plugin.register(ctx)
  await flush(); await flush()
  assert.equal(ctx.liveIntervals(5_000).length, 1)
  assert.equal(ctx.live()[0].data.detail, '…')

  // Every 5 s: a fresh read; a cold answer, a missing usage key or an error all read as loading.
  for (const reply of [filling(), { providers: [coldRow()] }, () => Promise.reject(new Error('gateway down'))]) {
    const calls = sdk.calls.length
    sdk.reply = reply
    mock.timers.setTime(Date.now() + 5_000)
    await ctx.tick(5_000)
    assert.equal(sdk.calls.length, calls + 1)
    assert.equal(sdk.queries.at(-1).staleTime, 0)
    assert.equal(ctx.live()[0].data.detail, '…')
  }

  // Windows arrive: the bar fills and the loop stops; the 60 s tick stays, cached.
  sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow(32)] }
  await ctx.tick(5_000)
  assert.equal(ctx.live()[0].data.detail, '[███░░░░░░░] 32%')
  assert.equal(ctx.liveIntervals(5_000).length, 0)
  assert.equal(ctx.liveIntervals(60_000).length, 1)
  await ctx.tick(60_000)
  assert.equal(sdk.queries.at(-1).staleTime, 55_000)

  // A reconnect restarts one loop; a second reconnect does not add another.
  ctx.emit('gateway.ready')
  sdk.reply = filling()
  ctx.emit('gateway.ready')
  assert.equal(ctx.liveIntervals(5_000).length, 1)

  // No windows for 60 s: the loop stops and the bar shows the empty mark.
  mock.timers.reset()
  mock.timers.enable({ apis: ['Date'], now })
  sdk.reply = filling()
  const slow = fakeCtx()
  plugin.register(slow)
  await flush(); await flush()
  sdk.reply = { providers: [coldRow()] }
  mock.timers.setTime(now + 55_000)
  await slow.tick(5_000)
  assert.equal(slow.live()[0].data.detail, '…')
  const calls = sdk.calls.length
  mock.timers.setTime(now + 60_000)
  await slow.tick(5_000)
  assert.equal(sdk.calls.length, calls, 'no read once the start window is over')
  assert.equal(slow.liveIntervals(5_000).length, 0)
  assert.equal(slow.live()[0].data.detail, '—')
})

// ---------- surface ----------

test('surface check: only allowed imports and rpc', async () => {
  // Behavior: with every forbidden door booby-trapped, a full cycle calls only model.options.
  const traps = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'localStorage']
  const saved = traps.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  const hit = []
  for (const name of traps) {
    Object.defineProperty(globalThis, name, { configurable: true, get() { hit.push(name); throw new Error(name) } })
  }
  try {
    sdk.reply = { provider: 'claude-subscription-directsdk', providers: [claudeRow()] }
    const ctx = fakeCtx()
    const guarded = new Proxy(ctx, {
      get(target, key) {
        if (['files', 'rest', 'socket', 'os'].includes(key)) hit.push(`ctx.${String(key)}`)
        return target[key]
      }
    })
    plugin.register(guarded)
    await ctx.tick()
    ctx.live()[0].data.onMenuOpenChange(true)
    ctx.live()[0].data.onMenuOpenChange(false)
  } finally {
    for (const [name, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, name, desc)
      else delete globalThis[name]
    }
  }
  assert.deepEqual(hit, [])
  assert.ok(sdk.calls.length > 0)
  for (const call of sdk.calls) {
    assert.equal(call.method, 'model.options')
    assert.deepEqual(call.params, { explicit_only: true })
  }

  // Contract: the desktop loader resolves only these specifiers, and the catalog bans these doors.
  const specifiers = [...SOURCE.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1])
  assert.ok(specifiers.length > 0)
  for (const s of specifiers) assert.ok(['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'].includes(s), s)
  const bannedWords = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'localStorage', 'keychain', 'picker_usage']
  for (const word of bannedWords) assert.ok(!new RegExp(`(?<![\\w$])${word}(?![\\w$])`).test(SOURCE), word)
  const bannedText = ['import(', 'window.hermesDesktop', 'ctx.files', 'ctx.rest', 'ctx.socket', 'cli.exec', 'ctx.os', '.claude', 'usage.bars']
  for (const text of bannedText) assert.ok(!SOURCE.includes(text), text)
  const methods = [...SOURCE.matchAll(/host\.request\(\s*['"]([^'"]+)['"]/g)].map(m => m[1])
  assert.deepEqual([...new Set(methods)], ['model.options'])
})

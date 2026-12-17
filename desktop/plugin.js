// Yet Another Usage Bar: one subscription usage window in the status bar,
// drawn like the context meter. It reads only the gateway's `model.options`
// answer, so it never sees a credential.
//
// Loaded uncompiled by the desktop app: no JSX, no relative imports.
import { Codicon, DropdownMenuItem, SegmentedControl, host, queryClient } from '@hermes/plugin-sdk'
import { useEffect, useSyncExternalStore } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const PLUGIN_ID = 'yet-another-usage-bar'
const REFRESH_MS = 60_000
// After load or a gateway (re)connect the gateway's usage cache is still filling:
// read fresh every START_RETRY_MS until windows appear or START_WINDOW_MS pass.
const START_RETRY_MS = 5_000
const START_WINDOW_MS = 60_000
const BAR_CELLS = 10
const DAY_MS = 24 * 60 * 60 * 1000
const NO_DATA = '—'
const ON_DEMAND_HINT = "Open the model picker to load this provider's usage"

// Built-in fake answer for screenshots and demos (storage key `demo`).
const DEMO_PAYLOAD = {
  provider: 'claude-demo',
  providers: [
    {
      slug: 'claude-demo',
      name: 'Claude',
      authenticated: true,
      usage: {
        windows: [
          { label: 'Current session', used_percent: 32, resets_at: hoursFromNow(2.8) },
          { label: 'Current week', used_percent: 47, resets_at: hoursFromNow(80) },
          { label: 'Extremely Long Model Family Name week', used_percent: 12, resets_at: hoursFromNow(80) }
        ]
      }
    },
    {
      slug: 'codex-demo',
      name: 'OpenAI Codex Subscription With A Long Name',
      authenticated: true,
      usage: {
        windows: [
          { label: 'Current session', used_percent: 71, resets_at: hoursFromNow(1.5) },
          { label: 'Current week', used_percent: 38, resets_at: hoursFromNow(120) }
        ]
      }
    },
    {
      slug: 'pooled-demo',
      name: 'Pooled Provider',
      authenticated: true,
      usage: {
        windows: [],
        accounts: [
          { id: 'one', label: 'Personal', state: 'ready', windows: [{ label: 'Current session', used_percent: 9 }] },
          { id: 'two', label: 'Team', state: 'ready', windows: [{ label: 'Current session', used_percent: 88 }] }
        ]
      }
    }
  ]
}

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString()
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const list = value => (Array.isArray(value) ? value : [])

function providerShortName(row) {
  const slug = String(row.slug ?? '').toLowerCase()

  if (slug.includes('claude') || slug.includes('anthropic')) {
    return 'Claude'
  }

  return typeof row.name === 'string' && row.name ? row.name : String(row.slug ?? 'Usage')
}

function windowShortName(label) {
  const text = String(label ?? '').trim()

  if (/^current session$/i.test(text)) {
    return '5-hour'
  }

  if (/^(current|this) week$/i.test(text)) {
    return 'Weekly'
  }

  const model = text.match(/^(.+) week$/i)

  return model ? `${model[1]} weekly` : text
}

function toWindow(raw, provider, idPrefix, suffix) {
  if (!isObject(raw)) {
    return null
  }

  const used = Number(raw.used_percent)

  if (raw.used_percent === null || raw.used_percent === undefined || !Number.isFinite(used)) {
    return null
  }

  const label = String(raw.label ?? '')
  const resets = typeof raw.resets_at === 'string' ? Date.parse(raw.resets_at) : NaN

  return {
    id: `${idPrefix}:${label}`,
    label,
    shortName: suffix ? `${windowShortName(label)} · ${suffix}` : windowShortName(label),
    providerName: provider.shortName,
    usedPercent: used,
    resetsAt: Number.isFinite(resets) ? resets : null
  }
}

const accountPrefix = (slug, account, index) => `${slug}:${String(account.id ?? index)}`

/** Turn a `model.options` answer into providers with usage windows. Never throws. */
export function normalizeUsage(result) {
  try {
    const providers = []
    let sawUsage = false
    let sawOnDemand = false

    for (const row of list(isObject(result) ? result.providers : null)) {
      if (!isObject(row) || !isObject(row.usage) || row.usage.unavailable === true || row.authenticated === false) {
        continue
      }

      sawUsage = true
      const slug = String(row.slug ?? '')
      const provider = { slug, shortName: providerShortName(row), windows: [] }

      for (const raw of list(row.usage.windows)) {
        const w = toWindow(raw, provider, slug, '')
        w && provider.windows.push(w)
      }

      list(row.usage.accounts).forEach((account, index) => {
        if (!isObject(account)) {
          return
        }

        const name = typeof account.label === 'string' && account.label ? account.label : `Account ${index + 1}`

        for (const raw of list(account.windows)) {
          const w = toWindow(raw, provider, accountPrefix(slug, account, index), name)
          w && provider.windows.push(w)
        }
      })

      if (provider.windows.length) {
        providers.push(provider)
      } else if (row.usage.on_demand === true) {
        sawOnDemand = true
      }
    }

    const status = providers.length ? 'ok' : sawOnDemand ? 'on_demand' : sawUsage ? 'loading' : 'empty'

    return { providers, status }
  } catch {
    return { providers: [], status: 'empty' }
  }
}

const resetOrder = w => (w.resetsAt === null ? Infinity : w.resetsAt)

/** The window to show: a saved id, `auto` (most used, earlier reset wins a tie), else the default. */
export function pickWindow(providers, choice, currentProvider) {
  const all = list(providers).flatMap(p => list(p?.windows))

  if (!all.length) {
    return null
  }

  if (choice === 'auto') {
    return all.reduce((best, w) =>
      w.usedPercent > best.usedPercent || (w.usedPercent === best.usedPercent && resetOrder(w) < resetOrder(best)) ? w : best
    )
  }

  const saved = typeof choice === 'string' && all.find(w => w.id === choice)

  if (saved) {
    return saved
  }

  const current = list(providers).find(p => p?.slug === currentProvider && list(p.windows).length)

  return current ? current.windows[0] : all[0]
}

const clampPercent = value => Math.max(0, Math.min(100, Number(value) || 0))

// Same cells as the app's context meter (contextBar in the desktop source).
function cells(percent) {
  const filled = Math.round((clampPercent(percent) / 100) * BAR_CELLS)

  return `${'█'.repeat(filled)}${'░'.repeat(BAR_CELLS - filled)}`
}

const shownPercent = (window, mode) => {
  const used = clampPercent(window.usedPercent)

  return mode === 'left' ? 100 - used : used
}

/** Bar detail text: `[███░░░░░░░] 32%`, or `[███████░░░] 68% left` in left mode. */
export function barText(window, mode) {
  const percent = shownPercent(window, mode)

  return `[${cells(percent)}] ${Math.round(percent)}%${mode === 'left' ? ' left' : ''}`
}

function clockText(resetsAt, now) {
  const when = new Date(resetsAt)
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const day = resetsAt - now > DAY_MS ? `${when.toLocaleDateString('en-US', { weekday: 'short' })} ` : ''

  // Recent ICU puts a narrow no-break space before AM/PM; keep plain spaces.
  return `${day}${time}`.replace(/\s/g, ' ')
}

// `in 45 min`, `in 2 hr 10 min`, or whole days past a day out, like the clock's weekday.
function relativeText(resetsAt, now) {
  const ms = resetsAt - now

  if (ms > DAY_MS) {
    const days = Math.round(ms / DAY_MS)

    return `in ${days} ${days === 1 ? 'day' : 'days'}`
  }

  const totalMinutes = Math.floor(ms / 60_000)

  if (totalMinutes < 1) {
    return 'in <1 min'
  }

  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  if (!hours) {
    return `in ${minutes} min`
  }

  return minutes ? `in ${hours} hr ${minutes} min` : `in ${hours} hr`
}

/** Reset text in the chosen form: `resets 2:30 PM`, `resets in 30 min`, or both. */
export function resetText(resetsAt, now, reset) {
  if (reset === 'time') {
    return `resets ${clockText(resetsAt, now)}`
  }

  if (reset === 'relative') {
    return `resets ${relativeText(resetsAt, now)}`
  }

  return `resets ${clockText(resetsAt, now)} (${relativeText(resetsAt, now)})`
}

const percentText = (window, mode) => `${Math.round(shownPercent(window, mode))}% ${mode === 'left' ? 'left' : 'used'}`

/** Hover text: `Claude · 5-hour window · 32% used · resets 5:50 PM (in 2 hr 50 min)`. */
export function tooltipText(window, mode, now, reset = 'both') {
  const parts = [window.providerName, `${window.shortName} window`, percentText(window, mode)]

  if (window.resetsAt !== null && window.resetsAt !== undefined) {
    parts.push(resetText(window.resetsAt, now, reset))
  }

  return parts.join(' · ')
}

/** What the popover lists: one section per provider, then the settings it offers. */
export function panelModel(providers, choice, mode, now = Date.now(), reset = 'both') {
  const ps = list(providers).filter(p => list(p?.windows).length)
  const picked = pickWindow(ps, choice, null)

  return {
    sections: ps.map(p => ({
      shortName: p.shortName,
      rows: p.windows.map(w => ({
        id: w.id,
        label: w.shortName,
        barPercent: shownPercent(w, mode),
        percentText: percentText(w, mode),
        resetText: w.resetsAt === null || w.resetsAt === undefined ? '' : resetText(w.resetsAt, now, reset)
      }))
    })),
    settings: {
      windows: [
        { id: 'auto', label: 'Most used' },
        ...ps.flatMap(p => p.windows.map(w => ({ id: w.id, label: `${w.providerName} ${w.shortName}` })))
      ],
      choice: choice === 'auto' ? 'auto' : (picked?.id ?? null),
      mode,
      reset
    }
  }
}

/** Saved settings, with anything unknown replaced by its default. */
export function readSettings(storage) {
  const get = (key, fallback) => {
    try {
      return storage.get(key, fallback)
    } catch {
      return fallback
    }
  }

  const choice = get('window', null)
  const mode = get('mode', 'used')
  const reset = get('reset', 'both')

  return {
    choice: typeof choice === 'string' ? choice : null,
    mode: mode === 'left' ? 'left' : 'used',
    reset: RESET_FORMS.some(form => form.id === reset) ? reset : 'both',
    demo: get('demo', false) === true
  }
}

/** Label, detail and tooltip for the current data. */
export function itemView(usage, settings, currentProvider, now) {
  if (usage?.status === 'ok') {
    const w = pickWindow(usage.providers, settings.choice, currentProvider)

    if (w) {
      return { label: w.providerName, detail: barText(w, settings.mode), title: tooltipText(w, settings.mode, now, settings.reset) }
    }
  }

  if (usage?.status === 'loading') {
    return { label: 'Usage', detail: '…', title: 'Usage is loading' }
  }

  if (usage?.status === 'on_demand') {
    return { label: 'Usage', detail: NO_DATA, title: ON_DEMAND_HINT }
  }

  return { label: 'Usage', detail: NO_DATA, title: 'No usage reported yet' }
}

// Id prefixes of the windows a row may keep: the provider's own, or one for each pooled
// account in state `unknown` (cold). Signed-out rows and usage the gateway withholds
// (`unavailable`, or a bare `plan_usage`) keep none.
function coldPrefixes(row) {
  const isWithheld = row?.usage?.unavailable === true || (row?.plan_usage && !row.usage)

  if (!isObject(row) || row.authenticated === false || isWithheld) {
    return []
  }

  const slug = String(row.slug ?? '')
  const accounts = row.usage?.accounts

  if (!Array.isArray(accounts)) {
    return [slug]
  }

  return accounts.flatMap((account, index) =>
    isObject(account) && account.state === 'unknown' ? [accountPrefix(slug, account, index)] : []
  )
}

// The gateway sends no windows while its usage cache is cold or stale, so such an answer
// keeps the last good ones that have not reset and whose provider or account is still cold.
function keepCurrent(good, result, now) {
  const prefixes = list(isObject(result) ? result.providers : null).flatMap(coldPrefixes)
  const isCold = w => prefixes.some(prefix => w.id === `${prefix}:${w.label}`)
  const isRunning = w => w.resetsAt === null || w.resetsAt > now

  const providers = good.providers
    .map(p => ({ ...p, windows: p.windows.filter(w => isCold(w) && isRunning(w)) }))
    .filter(p => p.windows.length)

  return providers.length ? { providers, status: 'ok' } : null
}

// Start reads pass `fresh`: a cached answer there would be the same empty one.
function readModelOptions(fresh) {
  return queryClient.fetchQuery({
    queryKey: [PLUGIN_ID, 'model.options'],
    queryFn: () => host.request('model.options', { explicit_only: true }),
    staleTime: fresh ? 0 : REFRESH_MS - 5_000
  })
}

// The popover copies the app's context panel. It sets no height, width cap or overflow of
// its own, so it grows to fit and the host menu's height cap is the only scroll.
const SMALL = 'text-[0.6875rem]'
const MODES = [
  { id: 'used', label: 'Used' },
  { id: 'left', label: 'Left' }
]
const RESET_FORMS = [
  { id: 'time', label: 'Time' },
  { id: 'relative', label: 'Relative' },
  { id: 'both', label: 'Both' }
]

function WindowRow({ row }) {
  const amount = row.resetText ? `${row.percentText} · ${row.resetText}` : row.percentText

  return jsxs('div', {
    className: 'flex flex-col gap-1',
    children: [
      jsxs('p', {
        className: `flex items-center justify-between gap-4 ${SMALL}`,
        children: [
          jsx('span', { className: 'whitespace-nowrap text-muted-foreground', children: row.label }),
          jsx('span', { className: 'whitespace-nowrap tabular-nums text-foreground', children: amount })
        ]
      }),
      jsx('div', {
        className: 'flex h-1.5 rounded-full bg-(--ui-stroke-tertiary)',
        'data-slot': 'usage-bar',
        children: jsx('span', {
          className: 'h-full rounded-full bg-muted-foreground',
          style: { width: `${row.barPercent}%` }
        })
      })
    ]
  })
}

function SettingRow({ label, options, value, onChange }) {
  return jsxs('div', {
    className: 'flex items-center justify-between gap-2',
    children: [
      jsx('span', { className: `whitespace-nowrap ${SMALL} text-muted-foreground`, children: label }),
      jsx(SegmentedControl, { options, value, onChange })
    ]
  })
}

function Settings({ settings, onChoice, onMode, onReset }) {
  const picker = settings.windows.length > 1 ? settings.windows : []

  return jsxs('div', {
    className: 'flex flex-col gap-1.5 border-t border-(--ui-stroke-tertiary) pt-2',
    children: [
      picker.length ? jsx('p', { className: `whitespace-nowrap ${SMALL} text-muted-foreground`, children: 'Status bar shows' }) : null,
      ...picker.map(w =>
        jsxs(
          DropdownMenuItem,
          {
            className: 'whitespace-nowrap',
            // Radix closes the menu on select unless it is prevented; picking keeps it open.
            onSelect: event => {
              event.preventDefault()
              onChoice(w.id)
            },
            children: [
              jsx(Codicon, { className: settings.choice === w.id ? '' : 'invisible', name: 'check', size: '0.75rem' }),
              w.label
            ]
          },
          w.id
        )
      ),
      jsx(SettingRow, { label: 'Percent', options: MODES, value: settings.mode, onChange: onMode }),
      jsx(SettingRow, { label: 'Reset time', options: RESET_FORMS, value: settings.reset, onChange: onReset })
    ]
  })
}

function UsagePanel({ store, onOpenChange }) {
  useEffect(() => {
    onOpenChange(true)

    return () => onOpenChange(false)
  }, [onOpenChange])

  const { usage, settings, message, now } = useSyncExternalStore(store.subscribe, store.get)
  const model = panelModel(usage.status === 'ok' ? usage.providers : [], settings.choice, settings.mode, now, settings.reset)

  const sections = model.sections.map(section =>
    jsxs(
      'section',
      {
        className: 'flex flex-col gap-2',
        children: [
          jsx('p', { className: 'whitespace-nowrap font-medium text-foreground', children: section.shortName }),
          ...section.rows.map(row => jsx(WindowRow, { row }, row.id))
        ]
      },
      section.shortName
    )
  )

  return jsxs('div', {
    className: 'flex w-max min-w-[18rem] flex-col gap-3 p-3 text-[0.75rem]',
    'data-slot': 'usage-panel',
    children: [
      sections.length ? null : jsx('p', { className: `whitespace-nowrap ${SMALL} text-muted-foreground`, children: message }),
      ...sections,
      jsx(Settings, { settings: model.settings, onChoice: store.setChoice, onMode: store.setMode, onReset: store.setReset })
    ]
  })
}

export default {
  id: PLUGIN_ID,
  name: 'Yet Another Usage Bar',
  register(ctx) {
    let usage = { providers: [], status: 'loading' }
    let lastGood = null
    let currentProvider = null
    let menuOpen = false
    let pending = false
    let shownKey = null
    let disposeItem = null
    let disposed = false
    let startUntil = 0
    let stopRetry = null
    let snapshot = null
    const listeners = new Set()

    const inStart = () => Date.now() < startUntil

    // In the start window an answer without windows, or an error, still reads as loading.
    const effective = () =>
      inStart() && !lastGood && usage.status !== 'ok' && usage.status !== 'on_demand'
        ? { providers: [], status: 'loading' }
        : usage

    const saveSetting = (key, value) => {
      try {
        ctx.storage.set(key, value)
      } catch {
        // Not saved: the choice still applies until the next load.
      }

      show()
    }

    // The open popover reads from here, so it follows changes without a new item.
    const store = {
      subscribe: listener => {
        listeners.add(listener)

        return () => listeners.delete(listener)
      },
      get: () => snapshot,
      setChoice: id => saveSetting('window', id),
      setMode: mode => saveSetting('mode', mode === 'left' ? 'left' : 'used'),
      setReset: reset => saveSetting('reset', reset)
    }

    const setMenuOpen = open => {
      menuOpen = open

      if (!open && pending) {
        show()
      }
    }

    const show = () => {
      if (disposed) {
        return
      }

      const now = Date.now()
      const settings = readSettings(ctx.storage)
      const shown = effective()
      const view = itemView(shown, settings, currentProvider, now)
      const choice = settings.choice === 'auto' ? 'auto' : (pickWindow(shown.providers, settings.choice, currentProvider)?.id ?? null)
      snapshot = { usage: shown, settings: { ...settings, choice }, message: view.title, now }
      listeners.forEach(listener => listener())

      const key = `${view.label}\n${view.detail}\n${view.title}`

      if (key === shownKey) {
        return
      }

      // The tooltip is fixed at registration, so a change needs a fresh item. While the menu
      // is open, wait: registering again then would remount the open popover.
      if (menuOpen) {
        pending = true

        return
      }

      pending = false
      shownKey = key
      disposeItem?.()
      disposeItem = ctx.register({
        id: 'usage',
        area: 'statusBar.right',
        data: {
          id: `${PLUGIN_ID}:usage`,
          variant: 'menu',
          label: view.label,
          detail: view.detail,
          title: view.title,
          menuAlign: 'end',
          toggleLabel: 'Subscription usage',
          menuClassName: 'w-auto border-(--ui-stroke-secondary) p-0',
          menuContent: jsx(UsagePanel, { store, onOpenChange: setMenuOpen }),
          onMenuOpenChange: setMenuOpen
        }
      })
    }

    const endStart = () => {
      startUntil = 0
      stopRetry?.()
      stopRetry = null
    }

    const refresh = async fresh => {
      try {
        const result = readSettings(ctx.storage).demo ? DEMO_PAYLOAD : await readModelOptions(fresh)
        const next = normalizeUsage(result)
        currentProvider = isObject(result) && typeof result.provider === 'string' ? result.provider : null

        if (next.status === 'ok') {
          lastGood = next
          endStart()
        } else if (lastGood) {
          lastGood = keepCurrent(lastGood, result, Date.now())
        }

        usage = lastGood ?? next
      } catch {
        usage = lastGood ?? { providers: [], status: 'empty' }
      }

      show()
    }

    // One retry loop at a time: a reconnect during the window starts it over.
    const start = () => {
      endStart()
      startUntil = Date.now() + START_WINDOW_MS
      stopRetry = ctx.setInterval(() => {
        if (inStart()) {
          refresh(true)
        } else {
          endStart()
          show()
        }
      }, START_RETRY_MS)
      refresh(true)
    }

    show()
    start()
    ctx.setInterval(() => refresh(false), REFRESH_MS)
    ctx.onEvent?.('gateway.ready', start)
    ctx.onDispose(() => {
      disposed = true
      endStart()
      disposeItem?.()
    })
  }
}

// Yet Another Usage Bar: one subscription usage window in the status bar,
// drawn like the context meter. It reads only the gateway's `model.options`
// answer, so it never sees a credential.
//
// Loaded uncompiled by the desktop app: no JSX, no relative imports.
import { host, queryClient } from '@hermes/plugin-sdk'
import { useEffect } from 'react'
import { jsx } from 'react/jsx-runtime'

const PLUGIN_ID = 'yet-another-usage-bar'
const REFRESH_MS = 60_000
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

function resetText(resetsAt, now) {
  const when = new Date(resetsAt)
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const day = resetsAt - now > DAY_MS ? `${when.toLocaleDateString('en-US', { weekday: 'short' })} ` : ''

  // Recent ICU puts a narrow no-break space before AM/PM; keep plain spaces.
  return `resets ${day}${time}`.replace(/\s/g, ' ')
}

/** Hover text: `Claude · 5-hour window · 32% used · resets 5:50 PM`. */
export function tooltipText(window, mode, now) {
  const percent = Math.round(shownPercent(window, mode))
  const parts = [window.providerName, `${window.shortName} window`, `${percent}% ${mode === 'left' ? 'left' : 'used'}`]

  if (window.resetsAt !== null && window.resetsAt !== undefined) {
    parts.push(resetText(window.resetsAt, now))
  }

  return parts.join(' · ')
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

  return {
    choice: typeof choice === 'string' ? choice : null,
    mode: mode === 'left' ? 'left' : 'used',
    demo: get('demo', false) === true
  }
}

/** Label, detail and tooltip for the current data. */
export function itemView(usage, settings, currentProvider, now) {
  if (usage?.status === 'ok') {
    const w = pickWindow(usage.providers, settings.choice, currentProvider)

    if (w) {
      return { label: w.providerName, detail: barText(w, settings.mode), title: tooltipText(w, settings.mode, now) }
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

function readModelOptions() {
  return queryClient.fetchQuery({
    queryKey: [PLUGIN_ID, 'model.options'],
    queryFn: () => host.request('model.options', { explicit_only: true }),
    staleTime: REFRESH_MS - 5_000
  })
}

function UsageMenu({ text, onOpenChange }) {
  useEffect(() => {
    onOpenChange(true)

    return () => onOpenChange(false)
  }, [onOpenChange])

  return jsx('div', {
    style: { padding: '8px 10px', fontSize: '12px', color: 'var(--ui-text-secondary)' },
    children: text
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

      const view = itemView(usage, readSettings(ctx.storage), currentProvider, Date.now())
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
          menuContent: jsx(UsageMenu, { text: view.title, onOpenChange: setMenuOpen }),
          onMenuOpenChange: setMenuOpen
        }
      })
    }

    const refresh = async () => {
      try {
        const result = readSettings(ctx.storage).demo ? DEMO_PAYLOAD : await readModelOptions()
        const next = normalizeUsage(result)
        currentProvider = isObject(result) && typeof result.provider === 'string' ? result.provider : null

        if (next.status === 'ok') {
          lastGood = next
        } else if (lastGood) {
          lastGood = keepCurrent(lastGood, result, Date.now())
        }

        usage = lastGood ?? next
      } catch {
        usage = lastGood ?? { providers: [], status: 'empty' }
      }

      show()
    }

    show()
    refresh()
    ctx.setInterval(refresh, REFRESH_MS)
    ctx.onDispose(() => {
      disposed = true
      disposeItem?.()
    })
  }
}

![Yet Another Usage Bar: matches the built-in context bar, used or left, settings in the popover](docs/images/banner.png)

# Yet Another Usage Bar

_Yes, another usage bar. We tried the others first. Honest._

![The status bar: the built-in context meter and Yet Another Usage Bar side by side](docs/images/bar.png)

**Yet Another Usage Bar** looks like it shipped with Hermes. It's drawn to match the built-in context bar right next to it: same font, same `[███░░░░]` bar, same popover. So your status bar looks like one set, not a collection of plugins.

Why another one? We tried the others. None of them did all of this:

- Work with the [Claude subscription plugin](https://github.com/NousResearch/hermes-official-plugins/tree/main/claude-subscription-directsdk)
- Show **used** or **left**, your choice
- Fit in its popup with no weird scrolling
- Match the context bar
- Let you change settings right in the popover, no digging through plugin settings

So we built yet another one. Sorry. You're welcome.

## What it shows

- **The bar.** One usage window, for example `Claude [███░░░░░░░] 32%`. By default it is the first window of the provider you are using. You can pin another window, or let the bar follow the most used one.
- **The tooltip.** Hover the bar to see the provider, the window, the percent and when the window resets: the clock time, the time left, or both (`resets 2:30 PM (in 30 min)`), as the **Reset time** setting says.

  ![The tooltip over the bar: Claude, 5-hour window, 28% used, resets 4:00 PM](docs/images/tooltip.png)

- **The popover.** Click the bar to see every provider that reports usage, with one row per window: its bar, percent and reset time. The settings sit below the list: **Status bar shows**, **Percent** and **Reset time**.

  ![The popover: Claude's 5-hour, Weekly and Fable weekly windows, with the settings below](docs/images/popover.png)

Usage comes from the Hermes gateway: the same numbers the model picker shows. A provider appears once the gateway reports usage for it. Some providers load usage only when you open the model picker; until then the bar's tooltip says so.

The bar has no color, like the context meter. In the redesigned Hermes Desktop shell, status bar items sit in the rail's System popover instead of a bottom strip.

## Install

You need Hermes Desktop. The plugin is one file, `desktop/plugin.js`, which the app loads from its plugin folder, `$HERMES_HOME/desktop-plugins/` (by default `~/.hermes/desktop-plugins/`).

1. Clone the repo:

   ```sh
   git clone https://github.com/chrisggraham/hermes-yet-another-usage-bar.git
   ```

2. Copy the plugin into the plugin folder:

   ```sh
   mkdir -p ~/.hermes/desktop-plugins/yet-another-usage-bar
   cp hermes-yet-another-usage-bar/desktop/plugin.js ~/.hermes/desktop-plugins/yet-another-usage-bar/
   ```

   If you set `HERMES_HOME`, use `$HERMES_HOME/desktop-plugins/yet-another-usage-bar` instead.

3. The app loads the file within a few seconds. If it does not, open the command palette (⌘K) and run **Reload desktop plugins**.

To update, pull the repo and copy `plugin.js` again. To turn the plugin off, use its switch in **Capabilities → Plugins**. To remove it, delete the `yet-another-usage-bar` folder.

## Settings

All three settings are in the popover, and each is saved as soon as you pick it.

| Setting | Choices | Default |
|---|---|---|
| **Status bar shows** | **Most used** (the fullest window; the earlier reset wins a tie), or any one window | The first window of the provider you are using |
| **Percent** | **Used** (`32%`) or **Left** (`68% left`) | Used |
| **Reset time** | **Time** (`resets 2:30 PM`), **Relative** (`resets in 30 min`) or **Both** (`resets 2:30 PM (in 30 min)`) | Both |

A reset more than a day out shows its weekday and whole days: `resets Thu 2:30 PM (in 3 days)`.

The bar refreshes every 60 seconds, and more often in the first minute after the app connects to the gateway. The time left stays current with each refresh.

## Demo data

The plugin has a built-in set of fake usage: three providers, long window names and two pooled accounts. It is off by default and has no switch in the app. It is there for screenshots and for checking that the popover fits.

To turn it on, open the developer tools (**View → Toggle Developer Tools**, or ⌥⌘I) and run this in the console:

```js
localStorage.setItem('hermes.plugin.yet-another-usage-bar.demo', 'true')
```

To turn it off:

```js
localStorage.removeItem('hermes.plugin.yet-another-usage-bar.demo')
```

The bar switches at its next refresh, within 60 seconds. Run **Reload desktop plugins** to switch at once.

## Data and safety

- **No network calls of its own.** The plugin never contacts a provider or any other service.
- **Reads only `model.options`.** It asks the Hermes gateway the app is already connected to for `model.options`, and reads the usage numbers in the answer. It never reads a credential, a file or a chat.
- **Stores three preferences and a demo flag** in the app's plugin storage: `window` (the window the bar shows), `mode` (used or left), `reset` (time, relative or both) and `demo` (off by default).
- No telemetry, no shell commands and no background process. Its only timers are the refreshes, which stop when the plugin is turned off.

## Development

Run the tests with Node 22 or later:

```sh
node --test test/*.test.mjs
```

To work on the plugin, link the repo's `desktop` folder into the plugin folder instead of copying the file:

```sh
ln -s "$PWD/desktop" ~/.hermes/desktop-plugins/yet-another-usage-bar
```

## Credits

The bar's cells, and the popover's layout and classes, are adapted from the context meter and context usage panel in [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT License, Copyright (c) 2025 Nous Research).

## License

[MIT](LICENSE)

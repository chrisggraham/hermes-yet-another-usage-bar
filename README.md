# Yet Another Usage Bar

A Hermes Desktop plugin that shows your subscription usage in the status bar, drawn like the built-in context meter.

![The usage bar in the status bar: Claude at 32% used](docs/images/bar.png)

## What it shows

- **The bar.** One usage window, for example `Claude [███░░░░░░░] 32%`. By default it is the first window of the provider you are using. You can pin another window, or let the bar follow the most used one.
- **The tooltip.** Hover the bar to see the provider, the window, the percent and when the window resets.

  ![The tooltip over the bar: provider, window, percent used and reset time](docs/images/tooltip.png)

- **The popover.** Click the bar to see every provider that reports usage, with one row per window: its bar, percent and reset time. The settings sit below the list.

  ![The popover: three providers and their usage windows, with the settings below](docs/images/popover.png)

Usage comes from the Hermes gateway: the same numbers the model picker shows. A provider appears once the gateway reports usage for it. Some providers load usage only when you open the model picker; until then the bar's tooltip says so.

The bar has no color, like the context meter. In the redesigned Hermes Desktop shell, status bar items sit in the rail's System popover instead of a bottom strip.

The screenshots use the plugin's built-in demo data (see [Demo data](#demo-data)), not a real account.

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

Both settings are in the popover, and each is saved as soon as you pick it.

| Setting | Choices | Default |
|---|---|---|
| **Status bar shows** | **Most used** (the fullest window; the earlier reset wins a tie), or any one window | The first window of the provider you are using |
| **Percent** | **Used** (`32%`) or **Left** (`68% left`) | Used |

The bar refreshes every 60 seconds, and more often in the first minute after the app connects to the gateway.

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
- **Stores two preferences and a demo flag** in the app's plugin storage: `window` (the window the bar shows), `mode` (used or left) and `demo` (off by default).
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

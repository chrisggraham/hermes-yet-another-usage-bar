# Yet Another Usage Bar

A Hermes Desktop plugin that shows one subscription usage window in the status bar, drawn like the built-in context meter:

```
Claude [███░░░░░░░] 32%
```

It reads only the usage the gateway already reports in `model.options`. It makes no network calls and never reads a credential.

Full setup and usage notes are coming soon.

## Tests

```sh
node --test test/*.test.mjs
```

## License

MIT

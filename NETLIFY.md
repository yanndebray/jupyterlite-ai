# Netlify variant — Anthropic Claude proxied through Netlify Functions

This variant of the JupyterLite AI demo serves the JupyterLite site and
proxies all Anthropic API traffic through a Netlify Edge Function so the
browser never sees the API key.

## Architecture

```
browser  ──>  /api/anthropic/v1/*   (same-origin, no key)
                     │
                     ▼
        Netlify Edge Function: anthropic-proxy
                     │  injects x-api-key from env
                     ▼
              api.anthropic.com/v1/*
```

The demo's `overrides.json` ships with a pre-configured provider named
"Claude (Netlify proxy)" pointing at `/api/anthropic/v1` with model
`claude-sonnet-4-6`. The user opens the site and immediately has a working
chat — no key entry, no settings.

## Files

- `netlify/edge-functions/anthropic-proxy.ts` — the proxy.
- `netlify.toml` — build & function config.
- `scripts/netlify-build.sh` — build steps (Python+Node, builds the
  JupyterLab extension, then `jupyter lite build`).
- `demo/overrides.json` — pre-configures the Anthropic provider to use
  `/api/anthropic/v1` as `baseURL`.
- `src/providers/built-in-providers.ts` — the Anthropic factory was
  patched to resolve a leading-`/` `baseURL` against `window.location.origin`,
  so the same config works on any deploy URL.

## Deploy

1. **Push this repo to GitHub** (any account; `gh` is fine).
2. **Create a new Netlify site** from that repo. Netlify will read
   `netlify.toml` automatically. No build settings needed in the UI.
3. **Set the env var**: in Netlify → Site settings → Environment variables,
   add:

   ```
   ANTHROPIC_API_KEY = sk-ant-...
   ```

   This is read by the edge function only. It is never bundled into the
   client.

4. **Deploy.** First build takes ~3-5 minutes (Python deps + JupyterLite
   build + edge function bundle).

## Verifying

After deploy:

```bash
# Should return a 401 if no x-api-key was injected, or a real response if it was.
curl -X POST https://YOUR-SITE.netlify.app/api/anthropic/v1/messages \
  -H 'anthropic-version: 2023-06-01' \
  -H 'content-type: application/json' \
  -d '{"model":"claude-sonnet-4-6","max_tokens":32,"messages":[{"role":"user","content":"hi"}]}'
```

If `ANTHROPIC_API_KEY` is set, this returns a real Claude response.

Then visit the site, open the chat panel; "Claude (Netlify proxy)" is
the default provider.

## Switching the model

Edit `demo/overrides.json` and change the `model` field. Available IDs are
listed in `src/providers/built-in-providers.ts` under `anthropicProvider.defaultModels`.

## Local preview

```bash
npx netlify dev
```

This runs the static site + edge function locally. Make sure
`ANTHROPIC_API_KEY` is in `.env` (Netlify CLI auto-loads it).

## Security notes

- The edge function strips client-supplied `x-api-key`, `authorization`,
  and `anthropic-dangerous-direct-browser-access` headers before forwarding,
  and replaces them with the server-side key.
- The proxy only forwards to paths under `/v1/`. Other paths return 404.
- There is no rate-limiting in the proxy. If you expose this publicly,
  add Netlify's edge rate-limit rules or a CAPTCHA upstream — otherwise
  anyone hitting your URL spends your Anthropic credits.

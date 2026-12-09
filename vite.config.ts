import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// The package step precedes Vite. Its source hash distinguishes releases built
// with the same timestamp as well as rebuilds with identical inputs.
const reproducibleVersion = process.env.SOURCE_DATE_EPOCH !== undefined && process.argv.includes('build')
  ? { version: { name: JSON.parse(readFileSync(new URL('./static/version.json', import.meta.url), 'utf8')).source_sha256 } }
  : {};

export default defineConfig({
  plugins: [sveltekit({ ...reproducibleVersion, preprocess: vitePreprocess(), adapter: adapter({ fallback: 'index.html', precompress: true }), prerender: { entries: [] }, csp: { mode: 'hash', directives: { 'default-src': ['self'], 'script-src': ['self', 'wasm-unsafe-eval'], 'style-src': ['self'], 'media-src': ['self', 'blob:'], 'img-src': ['self', 'https://tile.openstreetmap.org', 'blob:', 'data:'], 'connect-src': ['self', 'https://services.swpc.noaa.gov'], 'worker-src': ['self'], 'object-src': ['none'], 'base-uri': ['self'] } } })],
  test: { environment: 'node', include: ['tests/unit/**/*.test.ts', 'tests/contract/**/*.test.ts'] }
});

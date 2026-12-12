import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { PluginOption } from 'vite';

const evenHudFullReload = (): PluginOption => ({
	name: 'even-hud-full-reload',
	apply: 'serve',
	handleHotUpdate({ server, file }) {
		if (file.endsWith('index.html') || file.includes(`${String.raw`\\`}src${String.raw`\\`}`) || file.includes('/src/')) {
			// Force a full page refresh so the Even bridge reinitializes and redraws the HUD.
			server.ws.send({ type: 'full-reload', path: '*' });
			return [];
		}
	},
});

const getBaseUrl = (command: string) => {
	if (command === 'serve') return './';
	if (process.env.GITHUB_PAGES === 'true') {
		return process.env.STAGING === 'true' ? '/reddit-feed-even/staging/' : '/reddit-feed-even/';
	}
	return './';
};

/**
 * Files in public/ that are not for the package: the screenshots are for the repo and the listing,
 * nothing registers sw.js, and the Even app has no use for a web-app manifest or favicon.
 * The GitHub Pages build keeps them all, as before.
 */
const dropRepoOnlyFiles = (): PluginOption => ({
	name: 'drop-repo-only-files',
	apply: 'build',
	transformIndexHtml(html) {
		if (process.env.GITHUB_PAGES === 'true') return html;
		return html.replace(/[ \t]*<link rel="(?:manifest|icon)"[^>]*>\r?\n/g, '');
	},
	closeBundle() {
		if (process.env.GITHUB_PAGES === 'true') return;
		const repoOnly = ['screenshots', 'sw.js', 'manifest.json', 'favicon.ico'];
		for (const path of repoOnly) rmSync(`dist/${path}`, { recursive: true, force: true });
	},
});

/**
 * Source maps stay on this machine, in the gitignored .docs/sourcemaps/, to read crashes of a packaged
 * build. File names are hashed, so the maps of earlier builds stay too.
 */
const keepSourceMapsLocal = (): PluginOption => ({
	name: 'keep-source-maps-local',
	apply: 'build',
	closeBundle() {
		if (process.env.GITHUB_PAGES === 'true') return;
		if (!existsSync('dist/assets')) return;
		mkdirSync('.docs/sourcemaps', { recursive: true });
		for (const file of readdirSync('dist/assets')) {
			if (file.endsWith('.map')) renameSync(`dist/assets/${file}`, `.docs/sourcemaps/${file}`);
		}
	},
});

/** React's error messages link to react.dev, which the Even Hub review reports as an undeclared host. */
const dropReactErrorUrl = () => ({
	name: 'drop-react-error-url',
	apply: 'build' as const,
	renderChunk(code: string) {
		const url = 'https://react.dev/errors/';
		if (!code.includes(url)) return null;
		// Same length, so the source maps stay exact.
		return { code: code.replaceAll(url, 'React error number: '.padEnd(url.length)), map: null };
	},
});

export default defineConfig(({ command }) => ({
	plugins: [react(), dropReactErrorUrl(), tailwindcss(), evenHudFullReload(), dropRepoOnlyFiles(), keepSourceMapsLocal()],
	base: getBaseUrl(command),
	server: {
		host: true,
		port: 5173,
	},
	build: {
		outDir: 'dist',
		// Maps would triple the package size; only the GitHub Pages build ships them. 'hidden' leaves
		// the packaged JS without a pointer to a map.
		sourcemap: process.env.GITHUB_PAGES === 'true' ? true : 'hidden',
		target: 'es2022',
		rollupOptions: {
			output: {
				manualChunks(id) {
					if (id.includes('@evenrealities')) {
						return 'even-hub';
					}
				},
			},
		},
	},
}));

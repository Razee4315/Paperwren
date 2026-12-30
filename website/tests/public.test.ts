import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the site has source consumers for its font dependencies and local SVG copies', () => {
 const root = new URL('../src/', import.meta.url);
 const text = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter(path => /\.(astro|ts|css)$/.test(path))
  .map(source)
  .join('\n');
 const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
 for (const dependency of Object.keys(manifest.dependencies)) {
  if (dependency.startsWith('@fontsource')) assert.ok(text.includes(dependency), dependency);
 }
 for (const file of readdirSync(new URL('assets/icons/', root))) {
  if (file.endsWith('.svg')) assert.ok(text.includes(`assets/icons/${file}`), file);
 }
});

test('deletion instructions distinguish desktop stores, exported files and Android', () => {
 const privacy = source('pages/privacy.astro').replace(/\s+/g, ' ');
 const { identifier } = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
 for (const path of ['%APPDATA%\\', '~/Library/Application Support/', '~/.local/share/']) {
  assert.ok(privacy.includes(path + identifier), path);
 }
 assert.match(privacy, /Clear storage/);
 assert.match(privacy, /Back up notes and PDF marks/);
 assert.match(privacy, /excludes original PDFs, bookmarks, recognized text, saved signatures, stamps and settings/);
 assert.match(privacy, /within an hour can recover the photo/);
 assert.match(privacy, /folder can persist after the app closes/);
 assert.match(privacy, /does not erase exported PDFs/);
 assert.doesNotMatch(privacy, /removes everything|Removing the app removes them/i);
});

test('all descriptions of desktop checks include Linux and what GitHub sees', () => {
 for (const path of ['pages/privacy.astro', 'pages/security.astro', 'data/faq.ts']) {
  const text = source(path);
  assert.match(text, /Windows, macOS and Linux/);
  assert.match(text, /GitHub sees your IP address/);
  assert.match(text, /manually/);
 }
});

test('the guides explain flattening and lossless compression with the current controls', () => {
 const guides = source('data/guides.ts');
 assert.match(guides, /Flatten the form/);
 assert.match(guides, /PDF editor can still change/);
 assert.match(guides, /Keep pictures as they are/);
 assert.doesNotMatch(guides, /Make the form's answers part|no page limit/);
});

const channel = (byte: string) => {
 const c = Number.parseInt(byte, 16) / 255;
 return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
};
const luminance = (color: string) =>
 .2126 * channel(color.slice(1, 3)) + .7152 * channel(color.slice(3, 5)) + .0722 * channel(color.slice(5, 7));
function ink(rule: string, token: string) {
 const color = rule.match(new RegExp(`${token}:\\s*(#[a-f0-9]{6})\\b`, 'i'))?.[1];
 assert.ok(color, `Missing ${token}`);
 return color;
}
function readable(foreground: string, background: string) {
 const a = luminance(foreground);
 const b = luminance(background);
 // Leave headroom above 4.5 for the grain over the base colour.
 assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 5.5, `${foreground} on ${background}`);
}
test('small labels have contrast to spare on each declared surface', () => {
 const hero = source('components/Hero.astro').split('.hero {')[1]!.split('}')[0]!;
 readable(ink(hero, '--hero-detail'), ink(hero, 'background'));
 const home = source('pages/index.astro');
 const card = home.split('.card {')[1]!.split('}')[0]!;
 const other = home.split('.card + .card {')[1]!.split('}')[0]!;
 for (const surface of [card, other]) {
  readable(ink(card, '--ink-2'), ink(surface, 'background'));
  readable(ink(card, '--pine'), ink(surface, 'background'));
 }
 const themes = source('components/Themes.astro');
 for (const selector of ['.themes', '.themes[data-theme="sepia"]', '.themes[data-theme="dark"]']) {
  const rule = themes.split(`${selector} {`)[1]!.split('}')[0]!;
  readable(ink(rule, '--t-text-2'), ink(rule, '--t-bg'));
 }
});

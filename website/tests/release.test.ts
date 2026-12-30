import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changelogEntries, offlineRelease, publishedRelease, REPO, PAGE } from '../src/data/release.ts';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const release = {
 tag_name: `v${version}`,
 published_at: '2026-12-22T01:00:00Z',
 draft: false,
 prerelease: false,
 assets: [
  `Paperwren-v${version}-android.apk`,
  `Paperwren-v${version}-android-arm64.apk`,
  `Paperwren_${version}_x64-setup.exe`,
  `Paperwren_${version}_universal.dmg`,
  `Paperwren_${version}_amd64.AppImage`,
  `paperwren_${version}_amd64.deb`,
  `Paperwren-${version}-1.x86_64.rpm`,
 ].map(name => {
  return { name, state: 'uploaded', size: 1048576, browser_download_url: `https://github.com/${REPO}/releases/download/v${version}/${name}` };
 }),
};

test('offline previews have one source version and no invented download details', () => {
 const result = offlineRelease(version);
 assert.equal(result.version, version);
 assert.equal(result.date, undefined);
 assert.equal(Object.keys(result.downloads).length, 7);
 for (const file of Object.values(result.downloads)) assert.deepEqual(file, { url: PAGE, size: '' });
});

test('only names a published changelog entry when the exact heading is present', () => {
 const notes = '# Changes\r\n## 1.14.1\r\n- Upcoming\r\n## 1.14.0\r\n- Current\r\n## 1.13.0\r\n- Earlier';
 assert.deepEqual(changelogEntries(notes, '1.14.0', 1), ['1.14.0\r\n- Current\r\n']);
 assert.deepEqual(changelogEntries(notes, '1.14', 5), []);
});

test('the expected published tag provides exactly seven direct downloads', () => {
 const latest = publishedRelease(release, version);
 assert.equal(latest.date, '2026-12-22');
 assert.deepEqual(Object.values(latest.downloads).map(file => file.url), release.assets.map(asset => asset.browser_download_url));
 assert.equal(latest.downloads.android.size, '1.0 MB');
 assert.throws(() => publishedRelease(release, '0.0.0'), /Expected release/);
 assert.throws(() => publishedRelease({ ...release, draft: true }), /metadata/);
 assert.throws(() => publishedRelease({ ...release, prerelease: true }), /metadata/);
 assert.throws(() => publishedRelease({ ...release, published_at: '2026' }), /metadata/);
 for (const asset of release.assets) {
  const others = release.assets.filter(file => file !== asset);
  const name = asset.name.replace(version, '0.0.0');
  const stale = { ...asset, name, browser_download_url: asset.browser_download_url.replace(asset.name, name) };
  for (const assets of [
   others,
   [...release.assets, asset],
   [...others, stale],
   [...others, { ...asset, state: 'starter' }],
   [...others, { ...asset, size: 0 }],
   [...others, { ...asset, browser_download_url: PAGE }],
  ]) {
   assert.throws(() => publishedRelease({ ...release, assets }, version), /download/);
  }
 }
});

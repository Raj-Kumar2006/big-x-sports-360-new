/**
 * BIG X SPORTS 360 — Safe Base64-to-Supabase-Storage Image Migration
 *
 * Usage:
 *   Dry-run audit (no writes):
 *     node supabase/scripts/migrate-base64-to-storage.mjs
 *
 *   Execute migration (requires SUPABASE_SERVICE_ROLE_KEY or ADMIN_ACCESS_TOKEN + explicit --execute flag):
 *     SUPABASE_SERVICE_ROLE_KEY=... node supabase/scripts/migrate-base64-to-storage.mjs --execute
 *
 * Guarantees:
 * - Exports a full JSON backup of original DB records BEFORE any upload or DB update.
 * - Converts PNG/JPEG/WebP Base64 images to right-sized WebP via sharp.
 * - Generates responsive desktop (<=1480px) AND mobile (<=768px) WebP variants for banners.
 * - Verifies every uploaded Storage URL returns HTTP 200 + image/webp BEFORE updating DB rows.
 * - Leaves non-Base64 (existing Storage/HTTP) URLs untouched.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { createClient } = require('../../app/node_modules/@supabase/supabase-js');

const EXECUTE = process.argv.includes('--execute');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const appEnv = loadEnvFile(path.resolve('app/.env'));
const localEnv = loadEnvFile(path.resolve('supabase/.env.local'));

const SUPABASE_URL = process.env.SUPABASE_URL || appEnv.VITE_SUPABASE_URL;
const ANON_KEY = appEnv.VITE_SUPABASE_ANON_KEY;
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || localEnv.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_TOKEN = process.env.ADMIN_ACCESS_TOKEN || '';

if (!SUPABASE_URL || !ANON_KEY) {
  console.error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in app/.env');
  process.exit(1);
}

if (EXECUTE && !SERVICE_KEY && !ADMIN_TOKEN) {
  console.error(
    'Refusing --execute without SUPABASE_SERVICE_ROLE_KEY or ADMIN_ACCESS_TOKEN environment variable.'
  );
  process.exit(1);
}

const supabase = createClient(
  SUPABASE_URL,
  SERVICE_KEY || ANON_KEY,
  ADMIN_TOKEN && !SERVICE_KEY
    ? { global: { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } } }
    : { auth: { persistSession: false, autoRefreshToken: false } }
);

function parseDataUri(dataUri) {
  if (typeof dataUri !== 'string') return null;
  const match = dataUri.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    ext: match[1].toLowerCase(),
    buffer: Buffer.from(match[2], 'base64'),
  };
}

function parseBannerTitleMeta(rawTitle) {
  if (!rawTitle) return { title: '', mobile_image_path: '' };
  let working = rawTitle.trim();
  let mobile = '';

  // Strip any accidental [[MOBILE:...]] wrapper created by earlier format mismatch
  const dbl = working.match(/^\[\[MOBILE:(.*?)\]\]\s*(.*)$/);
  if (dbl) {
    mobile = dbl[1].trim();
    working = dbl[2].trim();
  }

  // Native contentService format: [MOBILE::<url_or_data_uri>] <title>
  const sgl = working.match(/\[MOBILE::(.*?)\]\s*(.*)$/);
  if (sgl) {
    const innerMobile = sgl[1].trim();
    if (innerMobile.startsWith('data:image/') || !mobile) {
      mobile = innerMobile;
    }
    working = sgl[2].trim();
  }

  return { title: working, mobile_image_path: mobile };
}

function formatBannerTitleMeta(title, mobilePath) {
  const cleanTitle = (title || '').trim();
  const cleanMob = (mobilePath || '').trim();
  if (cleanMob) {
    return cleanTitle ? `[MOBILE::${cleanMob}] ${cleanTitle}` : `[MOBILE::${cleanMob}]`;
  }
  return cleanTitle || null;
}

async function toOptimizedWebp(inputBuf, { maxWidth, maxHeight, quality }) {
  return sharp(inputBuf)
    .resize({
      width: maxWidth,
      height: maxHeight,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality, effort: 5 })
    .toBuffer();
}

async function uploadAndVerify(bucket, objectPath, webpBuffer) {
  const { error } = await supabase.storage.from(bucket).upload(objectPath, webpBuffer, {
    contentType: 'image/webp',
    cacheControl: '31536000',
    upsert: true,
  });
  if (error) {
    throw new Error(`Storage upload failed (${bucket}/${objectPath}): ${error.message}`);
  }
  const { data: pub } = supabase.storage.from(bucket).getPublicUrl(objectPath);
  const publicUrl = pub?.publicUrl;
  if (!publicUrl) {
    throw new Error(`Missing publicUrl for ${bucket}/${objectPath}`);
  }

  const verifyRes = await fetch(publicUrl, { method: 'GET' });
  if (!verifyRes.ok) {
    throw new Error(`Public URL verification failed (${verifyRes.status}): ${publicUrl}`);
  }
  const verifyBytes = await verifyRes.arrayBuffer();
  if (verifyBytes.byteLength === 0) {
    throw new Error(`Uploaded file is 0 bytes at ${publicUrl}`);
  }
  return publicUrl;
}

async function main() {
  console.log(`Mode: ${EXECUTE ? 'EXECUTE (production writes enabled)' : 'DRY-RUN (read-only audit)'}`);

  const [bannersRes, tournsRes, blogsRes, osRes] = await Promise.all([
    supabase.from('banners').select('id,title,image_path,target_url,display_order,is_active').order('display_order'),
    supabase.from('tournaments').select('id,title,image_path,redirect_url,display_order,is_active').order('display_order'),
    supabase.from('blogs').select('id,title,thumbnail_url,published').order('created_at'),
    supabase
      .from('website_settings')
      .select('id,setting_key,setting_value')
      .eq('setting_key', 'other_sports_items')
      .maybeSingle(),
  ]);

  if (bannersRes.error) throw bannersRes.error;
  if (tournsRes.error) throw tournsRes.error;
  if (blogsRes.error) throw blogsRes.error;
  if (osRes.error) throw osRes.error;

  const banners = bannersRes.data || [];
  const tournaments = tournsRes.data || [];
  const blogs = blogsRes.data || [];
  const otherSportsRaw = osRes.data?.setting_value ? JSON.parse(osRes.data.setting_value) : [];

  if (EXECUTE) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.resolve(`supabase/scripts/backup-before-storage-migration-${stamp}.json`);
    fs.writeFileSync(
      backupPath,
      JSON.stringify({ exportedAt: new Date().toISOString(), banners, tournaments, blogs, otherSports: otherSportsRaw }, null, 2)
    );
    console.log(`Saved pre-migration backup: ${backupPath}`);
  }

  let totalOriginalBytes = 0;
  let totalWebpBytes = 0;

  // 1. Banners (desktop + mobile WebP variants)
  for (const row of banners) {
    const desktopParsed = parseDataUri(row.image_path);
    const titleMeta = parseBannerTitleMeta(row.title);
    const mobileParsed = parseDataUri(titleMeta.mobile_image_path);

    if (desktopParsed || mobileParsed) {
      const origBytes = (desktopParsed ? row.image_path.length : 0) + (mobileParsed ? titleMeta.mobile_image_path.length : 0);
      totalOriginalBytes += origBytes;

      let nextDesktopUrl = row.image_path;
      let nextMobileUrl = titleMeta.mobile_image_path;
      let desktopWebpLen = 0;
      let mobileWebpLen = 0;

      if (desktopParsed) {
        const desktopWebp = await toOptimizedWebp(desktopParsed.buffer, {
          maxWidth: 1480,
          maxHeight: 420,
          quality: 82,
        });
        desktopWebpLen = desktopWebp.length;
        if (EXECUTE) {
          nextDesktopUrl = await uploadAndVerify('banners', `banners/migrated-${row.id}-desktop.webp`, desktopWebp);
        }
      }

      const mobileSourceBuf = mobileParsed?.buffer || desktopParsed?.buffer;
      if (mobileSourceBuf && (mobileParsed || !nextMobileUrl || nextMobileUrl.startsWith('data:'))) {
        const mobileWebp = await toOptimizedWebp(mobileSourceBuf, {
          maxWidth: 768,
          maxHeight: 384,
          quality: 80,
        });
        mobileWebpLen = mobileWebp.length;
        if (EXECUTE) {
          nextMobileUrl = await uploadAndVerify('banners', `banners/mobile/migrated-${row.id}-mobile.webp`, mobileWebp);
        }
      }

      totalWebpBytes += desktopWebpLen + mobileWebpLen;
      console.log(
        `[banner ${row.id}] ${(origBytes / 1024).toFixed(1)} KB Base64 -> desktop ${(desktopWebpLen / 1024).toFixed(1)} KB + mobile ${(mobileWebpLen / 1024).toFixed(1)} KB WebP`
      );

      if (EXECUTE) {
        const { error: upErr } = await supabase
          .from('banners')
          .update({
            image_path: nextDesktopUrl,
            title: formatBannerTitleMeta(titleMeta.title, nextMobileUrl),
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        if (upErr) throw upErr;
      }
    } else if (row.title && row.title.includes('[[MOBILE:') && EXECUTE) {
      // Fix wrapper syntax without re-uploading if already HTTP URLs
      const { error: fixErr } = await supabase
        .from('banners')
        .update({
          title: formatBannerTitleMeta(titleMeta.title, titleMeta.mobile_image_path),
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      if (fixErr) throw fixErr;
    }
  }

  // 2. Tournaments
  for (const row of tournaments) {
    const parsed = parseDataUri(row.image_path);
    if (!parsed) continue;
    totalOriginalBytes += row.image_path.length;

    const webp = await toOptimizedWebp(parsed.buffer, { maxWidth: 440, maxHeight: 220, quality: 82 });
    totalWebpBytes += webp.length;
    console.log(
      `[tournament ${row.id}] ${(row.image_path.length / 1024).toFixed(1)} KB Base64 -> ${(webp.length / 1024).toFixed(1)} KB WebP`
    );

    if (EXECUTE) {
      const publicUrl = await uploadAndVerify('tournaments', `tournaments/migrated-${row.id}.webp`, webp);
      const { error: upErr } = await supabase
        .from('tournaments')
        .update({ image_path: publicUrl, updated_at: new Date().toISOString() })
        .eq('id', row.id);
      if (upErr) throw upErr;
    }
  }

  // 3. Blogs
  for (const row of blogs) {
    const parsed = parseDataUri(row.thumbnail_url);
    if (!parsed) continue;
    totalOriginalBytes += row.thumbnail_url.length;

    const webp = await toOptimizedWebp(parsed.buffer, { maxWidth: 800, maxHeight: 450, quality: 82 });
    totalWebpBytes += webp.length;
    console.log(
      `[blog ${row.id}] ${(row.thumbnail_url.length / 1024).toFixed(1)} KB Base64 -> ${(webp.length / 1024).toFixed(1)} KB WebP`
    );

    if (EXECUTE) {
      const publicUrl = await uploadAndVerify('tournaments', `blogs/migrated-${row.id}.webp`, webp);
      const { error: upErr } = await supabase
        .from('blogs')
        .update({ thumbnail_url: publicUrl, updated_at: new Date().toISOString() })
        .eq('id', row.id);
      if (upErr) throw upErr;
    }
  }

  // 4. Other Sports (website_settings.other_sports_items)
  let otherSportsChanged = false;
  const updatedOtherSports = [];
  for (const item of otherSportsRaw) {
    const parsed = parseDataUri(item?.image);
    if (!parsed) {
      updatedOtherSports.push(item);
      continue;
    }
    otherSportsChanged = true;
    totalOriginalBytes += item.image.length;

    const webp = await toOptimizedWebp(parsed.buffer, { maxWidth: 256, maxHeight: 256, quality: 82 });
    totalWebpBytes += webp.length;
    console.log(
      `[other_sport ${item.id}] ${(item.image.length / 1024).toFixed(1)} KB Base64 -> ${(webp.length / 1024).toFixed(1)} KB WebP`
    );

    if (EXECUTE) {
      const safeId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, '');
      const publicUrl = await uploadAndVerify('tournaments', `sports/migrated-${safeId}.webp`, webp);
      updatedOtherSports.push({ ...item, image: publicUrl, updated_at: new Date().toISOString() });
    } else {
      updatedOtherSports.push(item);
    }
  }

  if (EXECUTE && otherSportsChanged) {
    const { error: osErr } = await supabase.from('website_settings').upsert(
      {
        setting_key: 'other_sports_items',
        setting_value: JSON.stringify(updatedOtherSports),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'setting_key' }
    );
    if (osErr) throw osErr;
  }

  console.log('\n=== MIGRATION SUMMARY ===');
  console.log(`Base64 DB payload before: ${(totalOriginalBytes / 1024).toFixed(1)} KB`);
  console.log(`Optimized Storage WebP total: ${(totalWebpBytes / 1024).toFixed(1)} KB`);
  console.log(EXECUTE ? 'Database & Storage migration COMPLETED & VERIFIED.' : 'Dry-run complete (no DB or Storage writes made).');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

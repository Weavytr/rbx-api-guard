import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const INDEX_SCHEMA_VERSION = 2;

export const SECURITY_NAMES = [
  'None',
  'PluginSecurity',
  'LocalUserSecurity',
  'RobloxScriptSecurity',
  'RobloxSecurity',
  'NotAccessibleSecurity',
];

const SECURITY_TO_ID = new Map(SECURITY_NAMES.map((name, idx) => [name, idx]));

export const THREAD_SAFETY_NAMES = ['Unsafe', 'ReadSafe', 'Safe'];
const THREAD_SAFETY_TO_ID = new Map(THREAD_SAFETY_NAMES.map((name, idx) => [name, idx]));

export const MEMBER_KIND = {
  Property: 0,
  Function: 1,
  Event: 2,
  Callback: 3,
};

export const MEMBER_KIND_NAMES = ['Property', 'Function', 'Event', 'Callback'];

export const MEMBER_FLAGS = {
  DEPRECATED: 1,
  NOT_SCRIPTABLE: 2,
  READ_ONLY: 4,
};

const STUDIO_VERSION_URL = 'https://clientsettings.roblox.com/v2/client-version/WindowsStudio64';
const TRACKER_VERSION_URL = 'https://raw.githubusercontent.com/MaximumADHD/Roblox-Client-Tracker/roblox/version.txt';
const TRACKER_DUMP_URL = 'https://raw.githubusercontent.com/MaximumADHD/Roblox-Client-Tracker/roblox/Full-API-Dump.json';

export function getCacheDir() {
  if (process.env.RBX_API_GUARD_CACHE) return process.env.RBX_API_GUARD_CACHE;
  const base =
    process.env.LOCALAPPDATA ||
    process.env.XDG_CACHE_HOME ||
    path.join(os.homedir(), '.cache');
  return path.join(base, 'rbx-api-guard');
}

export function getIndexPath(cacheDir = getCacheDir()) {
  return path.join(cacheDir, 'api-index.json');
}

function toSecurityId(value) {
  if (typeof value !== 'string') return 0;
  return SECURITY_TO_ID.get(value) ?? 0;
}

function toThreadSafetyId(value) {
  if (typeof value !== 'string') return 0;
  return THREAD_SAFETY_TO_ID.get(value) ?? 0;
}

function extractStringTags(tags) {
  const result = new Set();
  if (!Array.isArray(tags)) return result;
  for (const tag of tags) {
    if (typeof tag === 'string') result.add(tag);
  }
  return result;
}

function extractPreferredName(tags) {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (tag && typeof tag === 'object' && typeof tag.PreferredDescriptorName === 'string') {
      return tag.PreferredDescriptorName;
    }
  }
  return null;
}

function formatTypeName(typeObj) {
  if (!typeObj) return '';
  if (Array.isArray(typeObj)) {
    return typeObj.map((t) => t?.Name || 'any').join(', ');
  }
  return typeof typeObj.Name === 'string' ? typeObj.Name : '';
}

function formatParams(params) {
  if (!Array.isArray(params) || params.length === 0) return '';
  return params
    .map((p) => {
      const typeName = formatTypeName(p.Type) || 'any';
      const opt = p.Default !== undefined ? '?' : '';
      return `${p.Name}${opt}: ${typeName}`;
    })
    .join(', ');
}

/**
 * Compiles a raw Roblox Full-API-Dump.json object into a compact v2 lookup index.
 * Member tuple: [kind, readSec, writeSec, flags, threadSafety, typeName, paramsSig, preferred?]
 */
export function buildApiIndex(dump, meta = {}) {
  if (!dump || !Array.isArray(dump.Classes) || !Array.isArray(dump.Enums)) {
    throw new Error('Invalid Roblox API dump: missing Classes or Enums arrays');
  }
  if (dump.Classes.length < 100 || dump.Enums.length < 50) {
    throw new Error(
      `Roblox API dump looks truncated (${dump.Classes.length} classes, ${dump.Enums.length} enums)`
    );
  }

  const classes = {};
  for (const cls of dump.Classes) {
    const tags = extractStringTags(cls.Tags);
    const entry = { m: {} };

    if (cls.Superclass && cls.Superclass !== '<<<ROOT>>>') {
      entry.s = cls.Superclass;
    }
    if (!tags.has('NotCreatable')) entry.c = 1;
    if (tags.has('Service')) entry.sv = 1;
    if (tags.has('Deprecated')) entry.d = 1;

    for (const member of cls.Members || []) {
      const mTags = extractStringTags(member.Tags);
      const kind = MEMBER_KIND[member.MemberType] ?? 0;

      let readSec = 0;
      let writeSec = 0;
      if (typeof member.Security === 'string') {
        readSec = toSecurityId(member.Security);
        writeSec = readSec;
      } else if (member.Security && typeof member.Security === 'object') {
        readSec = toSecurityId(member.Security.Read);
        writeSec = toSecurityId(member.Security.Write);
      }

      let flags = 0;
      if (mTags.has('Deprecated')) flags |= MEMBER_FLAGS.DEPRECATED;
      if (mTags.has('NotScriptable')) flags |= MEMBER_FLAGS.NOT_SCRIPTABLE;
      if (mTags.has('ReadOnly')) flags |= MEMBER_FLAGS.READ_ONLY;

      const ts = toThreadSafetyId(member.ThreadSafety);
      const typeName =
        kind === MEMBER_KIND.Property
          ? formatTypeName(member.ValueType)
          : formatTypeName(member.ReturnType);
      const paramsSig =
        kind === MEMBER_KIND.Property ? '' : formatParams(member.Parameters);

      const tuple = [kind, readSec, writeSec, flags, ts, typeName, paramsSig];
      const preferred = extractPreferredName(member.Tags);
      if (preferred) tuple.push(preferred);

      entry.m[member.Name] = tuple;
    }

    classes[cls.Name] = entry;
  }

  const enums = {};
  for (const en of dump.Enums) {
    const items = [];
    for (const item of en.Items || []) {
      items.push(item.Name);
      if (Array.isArray(item.LegacyNames)) {
        for (const legacy of item.LegacyNames) {
          if (typeof legacy === 'string' && !items.includes(legacy)) {
            items.push(legacy);
          }
        }
      }
    }
    enums[en.Name] = items;
  }

  return {
    schemaVersion: INDEX_SCHEMA_VERSION,
    version: meta.version || String(dump.Version ?? 'unknown'),
    clientVersionUpload: meta.clientVersionUpload || null,
    source: meta.source || 'unknown',
    fetchedAt: new Date().toISOString(),
    classes,
    enums,
  };
}

async function fetchJson(url, timeoutMs = 15000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

async function fetchText(url, timeoutMs = 10000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

/**
 * Fetches the live Roblox Full-API-Dump.json (official CDN first, tracker mirror fallback)
 * and writes the compact index atomically to the local cache.
 */
export async function syncApiIndex(cacheDir = getCacheDir()) {
  let dump;
  let meta;

  try {
    const info = await fetchJson(STUDIO_VERSION_URL);
    if (!info?.clientVersionUpload) {
      throw new Error('Missing clientVersionUpload from Roblox client settings');
    }
    const cdnUrl = `https://setup.rbxcdn.com/${info.clientVersionUpload}-Full-API-Dump.json`;
    dump = await fetchJson(cdnUrl, 30000);
    meta = {
      version: info.version,
      clientVersionUpload: info.clientVersionUpload,
      source: cdnUrl,
    };
  } catch (cdnErr) {
    const version = (await fetchText(TRACKER_VERSION_URL).catch(() => 'unknown')).trim();
    dump = await fetchJson(TRACKER_DUMP_URL, 30000);
    meta = {
      version,
      clientVersionUpload: null,
      source: TRACKER_DUMP_URL,
      fallbackReason: cdnErr.message,
    };
  }

  const index = buildApiIndex(dump, meta);
  const indexPath = getIndexPath(cacheDir);
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpPath = `${indexPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(index));
  fs.renameSync(tmpPath, indexPath);

  return { index, indexPath };
}

export function loadCachedIndex(cacheDir = getCacheDir()) {
  const indexPath = getIndexPath(cacheDir);
  if (!fs.existsSync(indexPath)) return null;
  const raw = fs.readFileSync(indexPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed?.schemaVersion !== INDEX_SCHEMA_VERSION) return null;
  return parsed;
}

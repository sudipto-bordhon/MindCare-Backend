import crypto from 'node:crypto';
import { AIProviderKeyConfigModel, isMongoConnected } from '../models/database.js';

const CONFIG_ID = 'ai-provider-keys';
const CACHE_TTL_MS = 15_000;
const providerCache = new Map();
const activeKeyIds = new Map();

function providerFields(provider) {
  const fields = {
    gemini: { keys: 'geminiKeys', environment: 'useGeminiEnvironmentKeys', preferred: 'preferredGeminiKeyId' },
    openai: { keys: 'openaiKeys', environment: 'useOpenAIEnvironmentKeys', preferred: 'preferredOpenAIKeyId' },
    groq: { keys: 'groqKeys', environment: 'useGroqEnvironmentKeys', preferred: 'preferredGroqKeyId' },
  };
  return fields[provider];
}

function environmentKeys(provider) {
  const environmentNames = {
    gemini: 'GEMINI_API_KEY',
    openai: 'OPENAI_API_KEY',
    groq: 'GROQ_API_KEY',
  };
  const raw = process.env[environmentNames[provider]];
  return (raw || '')
    .split(/[\r\n,]+/)
    .map(value => value.trim())
    .filter(Boolean)
    .map((value, index) => ({
      id: `env-${provider}-${index + 1}`,
      value,
      source: 'environment',
    }));
}

function encryptionKey() {
  const secret = process.env.AI_KEYS_ENCRYPTION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('Set AI_KEYS_ENCRYPTION_SECRET to a random secret of at least 32 characters before managing AI keys.');
  }
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function encryptKey(value, id) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(id, 'utf8'));
  const encryptedKey = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    id,
    encryptedKey: encryptedKey.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    lastFour: value.slice(-4),
  };
}

function decryptKey(record) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(record.iv, 'base64'),
  );
  decipher.setAAD(Buffer.from(record.id, 'utf8'));
  decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(record.encryptedKey, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

async function loadStoredConfig() {
  if (!isMongoConnected) return null;
  return AIProviderKeyConfigModel.findOne({ id: CONFIG_ID }).lean();
}

function orderedKeys(provider, keys, preferredKeyId) {
  const activeKeyId = activeKeyIds.get(provider);
  if (!activeKeyId && !preferredKeyId) return keys;
  const rank = id => (id === activeKeyId ? 0 : id === preferredKeyId ? 1 : 2);
  return [...keys].sort((a, b) => rank(a.id) - rank(b.id));
}

export async function getRuntimeAIKeys(provider) {
  const now = Date.now();
  const cached = providerCache.get(provider);
  if (cached && cached.expiresAt > now) return orderedKeys(provider, cached.keys, cached.preferredKeyId);

  let storedKeys = [];
  let useEnvironmentKeys = true;
  let preferredKeyId = null;
  try {
    const config = await loadStoredConfig();
    if (config) {
      const fields = providerFields(provider);
      storedKeys = (config[fields.keys] || []).map(record => ({
        id: record.id,
        value: decryptKey(record),
        source: 'admin',
      }));
      useEnvironmentKeys = config[fields.environment] ?? true;
      preferredKeyId = config[fields.preferred] || null;
    }
  } catch (error) {
    console.error('Unable to load encrypted AI provider keys:', error);
    throw error;
  }

  const keys = [
    ...storedKeys,
    ...(useEnvironmentKeys ? environmentKeys(provider) : []),
  ];
  providerCache.set(provider, { keys, useEnvironmentKeys, preferredKeyId, expiresAt: now + CACHE_TTL_MS });
  return orderedKeys(provider, keys, preferredKeyId);
}

export function markAIKeyActive(provider, id) {
  activeKeyIds.set(provider, id);
}

export function getCachedActiveAIKeyId(provider) {
  return activeKeyIds.get(provider) || null;
}

export function hasCachedAIProviderKeys() {
  return Array.from(providerCache.values()).some(cache => cache.keys.length > 0);
}

export async function hasConfiguredAIProviderKeys() {
  if (hasCachedAIProviderKeys()) return true;
  if (['openai', 'groq', 'gemini'].some(provider => environmentKeys(provider).length > 0)) return true;
  const config = await loadStoredConfig();
  return Boolean(config && (
    config.geminiKeys?.length > 0
    || config.openaiKeys?.length > 0
    || config.groqKeys?.length > 0
  ));
}

export async function getAdminAIKeySettings() {
  const config = await loadStoredConfig();
  const settings = {};

  for (const provider of ['openai', 'groq', 'gemini']) {
    const fields = providerFields(provider);
    const managedRecords = config?.[fields.keys] || [];
    const environment = environmentKeys(provider);
    const activeKeyId = getCachedActiveAIKeyId(provider);
    const preferredKeyId = config?.[fields.preferred] || null;
    const keys = [
      ...managedRecords.map(record => ({
        id: record.id,
        masked: `••••${record.lastFour}`,
        source: 'admin',
      })),
      ...environment.map(key => ({
        id: key.id,
        masked: `••••${key.value.slice(-4)}`,
        source: 'environment',
      })),
    ];
    settings[provider] = {
      keys: activeKeyId || preferredKeyId
        ? keys.sort((a, b) => {
          const rank = id => (id === activeKeyId ? 0 : id === preferredKeyId ? 1 : 2);
          return rank(a.id) - rank(b.id);
        })
        : keys,
      useEnvironmentKeys: config?.[fields.environment] ?? true,
      environmentConfigured: environment.length > 0,
      activeKeyId,
      preferredKeyId,
    };
  }

  return settings;
}

async function getOrCreateAIKeyConfig() {
  if (!isMongoConnected) throw new Error('MongoDB storage is required to manage AI keys.');
  const config = await AIProviderKeyConfigModel.findOneAndUpdate(
    { id: CONFIG_ID },
    { $setOnInsert: { geminiKeys: [], openaiKeys: [], groqKeys: [], useGeminiEnvironmentKeys: true, useOpenAIEnvironmentKeys: true, useGroqEnvironmentKeys: true } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  if (!config) throw new Error('Unable to initialize AI key storage.');
  return config;
}

export async function addAdminAIKeys(provider, values) {
  const config = await getOrCreateAIKeyConfig();
  const fields = providerFields(provider);
  const existing = config[fields.keys] || [];
  const uniqueValues = [...new Set(values)];
  const maximumKeys = provider === 'groq' ? 30 : 20;
  if (existing.length + uniqueValues.length > maximumKeys) {
    throw new Error(`A maximum of ${maximumKeys} keys per provider is allowed.`);
  }
  const existingValues = new Set(existing.map(record => decryptKey(record)));
  const newRecords = uniqueValues
    .filter(value => !existingValues.has(value))
    .map(value => encryptKey(value, crypto.randomUUID()));
  if (newRecords.length === 0) throw new Error('These API keys are already configured.');

  await AIProviderKeyConfigModel.updateOne(
    { id: CONFIG_ID },
    { $set: { [fields.keys]: [...existing, ...newRecords] } },
  );
  providerCache.delete(provider);
}

export async function removeAdminAIKey(provider, id) {
  if (!isMongoConnected) throw new Error('MongoDB storage is required to manage AI keys.');
  const fields = providerFields(provider);
  const config = await AIProviderKeyConfigModel.findOne({ id: CONFIG_ID }).lean();
  if (!config) return false;
  const existing = config[fields.keys] || [];
  if (!existing.some(record => record.id === id)) return false;
  const update = {
    $set: { [fields.keys]: existing.filter(record => record.id !== id) },
  };
  if (config[fields.preferred] === id) update.$unset = { [fields.preferred]: 1 };
  await AIProviderKeyConfigModel.updateOne(
    { id: CONFIG_ID },
    update,
  );
  if (activeKeyIds.get(provider) === id) activeKeyIds.delete(provider);
  providerCache.delete(provider);
  return true;
}

export async function replaceAdminAIKey(provider, id, value) {
  const config = await getOrCreateAIKeyConfig();
  const fields = providerFields(provider);
  const existing = config[fields.keys] || [];
  if (!existing.some(record => record.id === id)) return false;
  if (existing.some(record => record.id !== id && decryptKey(record) === value)) {
    throw new Error('This API key is already configured for the provider.');
  }
  await AIProviderKeyConfigModel.updateOne(
    { id: CONFIG_ID },
    { $set: { [fields.keys]: existing.map(record => (record.id === id ? encryptKey(value, id) : record)) } },
  );
  providerCache.delete(provider);
  return true;
}

export async function setUseEnvironmentAIKeys(provider, enabled) {
  await getOrCreateAIKeyConfig();
  const fields = providerFields(provider);
  await AIProviderKeyConfigModel.findOneAndUpdate(
    { id: CONFIG_ID },
    {
      $set: { [fields.environment]: enabled },
      $setOnInsert: { geminiKeys: [], openaiKeys: [], groqKeys: [] },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  providerCache.delete(provider);
  if (!enabled) {
    const config = await AIProviderKeyConfigModel.findOne({ id: CONFIG_ID }).lean();
    if (config?.[fields.preferred]?.startsWith(`env-${provider}-`)) {
      await AIProviderKeyConfigModel.updateOne({ id: CONFIG_ID }, { $unset: { [fields.preferred]: 1 } });
    }
    if (activeKeyIds.get(provider)?.startsWith(`env-${provider}-`)) activeKeyIds.delete(provider);
  }
}

export async function setPreferredAIKey(provider, id) {
  const config = await getOrCreateAIKeyConfig();
  const fields = providerFields(provider);
  const managedKeys = config[fields.keys] || [];
  const isManagedKey = managedKeys.some(record => record.id === id);
  const isEnabledEnvironmentKey = (config[fields.environment] ?? true)
    && environmentKeys(provider).some(key => key.id === id);
  if (!isManagedKey && !isEnabledEnvironmentKey) {
    throw new Error('Choose an available key for this provider.');
  }
  await AIProviderKeyConfigModel.updateOne({ id: CONFIG_ID }, { $set: { [fields.preferred]: id } });
  activeKeyIds.delete(provider);
  providerCache.delete(provider);
}

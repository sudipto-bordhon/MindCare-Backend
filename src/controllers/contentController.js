import { randomUUID } from 'node:crypto';
import { AdminAuditEventModel, AdminContentConfigModel, isMongoConnected } from '../models/database.js';

const CONFIG_ID = 'admin-content';
const INSTRUMENT_IDS = new Set(['phq9', 'gad7', 'burnout']);
const ACTIVITY_CATEGORIES = new Set(['breathing', 'grounding', 'relaxation', 'sleep', 'mindfulness']);

function unavailable(res) {
  if (isMongoConnected) return false;
  res.status(503).json({ error: 'MongoDB content storage is unavailable.' });
  return true;
}

function validString(value, maxLength, allowEmpty = false) {
  return typeof value === 'string'
    && value.length <= maxLength
    && (allowEmpty || Boolean(value.trim()));
}

function validKnowledgeCards(cards) {
  return Array.isArray(cards)
    && cards.length <= 300
    && cards.every(card =>
      card
      && validString(card.id, 100)
      && validString(card.titleEn, 200)
      && validString(card.titleBn, 200)
      && validString(card.contentEn, 12000)
      && validString(card.contentBn, 12000)
      && validString(card.category, 100)
      && validString(card.createdAt, 80)
    );
}

function validTextList(value) {
  return Array.isArray(value)
    && value.length <= 40
    && value.every(item => validString(item, 1000));
}

function validActivities(activities) {
  return Array.isArray(activities)
    && activities.length <= 300
    && activities.every(activity =>
      activity
      && validString(activity.id, 100)
      && validString(activity.titleEn, 200)
      && validString(activity.titleBn, 200)
      && validString(activity.descriptionEn, 6000)
      && validString(activity.descriptionBn, 6000)
      && ACTIVITY_CATEGORIES.has(activity.category)
      && Number.isInteger(activity.durationMinutes)
      && activity.durationMinutes >= 1
      && activity.durationMinutes <= 180
      && validTextList(activity.instructionsEn)
      && validTextList(activity.instructionsBn)
      && (activity.audioSupported === undefined || typeof activity.audioSupported === 'boolean')
    );
}

function validScreeningInstruments(instruments) {
  return Array.isArray(instruments)
    && instruments.length === INSTRUMENT_IDS.size
    && instruments.every(instrument =>
      instrument
      && INSTRUMENT_IDS.has(instrument.id)
      && validString(instrument.code, 40)
      && validString(instrument.titleEn, 200)
      && validString(instrument.titleBn, 200)
      && validString(instrument.descriptionEn, 2000, true)
      && validString(instrument.descriptionBn, 2000, true)
      && validString(instrument.disclaimerEn, 2000, true)
      && validString(instrument.disclaimerBn, 2000, true)
      && typeof instrument.isStandardized === 'boolean'
      && validString(instrument.licenseInfo, 1000, true)
      && Array.isArray(instrument.questions)
      && instrument.questions.length > 0
      && instrument.questions.length <= 30
      && instrument.questions.every(question =>
        question
        && Number.isInteger(question.id)
        && validString(question.textEn, 1000)
        && validString(question.textBn, 1000)
      )
      && validTextList(instrument.optionsEn)
      && validTextList(instrument.optionsBn)
      && Array.isArray(instrument.scoringBands)
      && instrument.scoringBands.length > 0
      && instrument.scoringBands.length <= 20
      && instrument.scoringBands.every(band =>
        band
        && Number.isFinite(band.min)
        && Number.isFinite(band.max)
        && band.min >= 0
        && band.max >= band.min
        && validString(band.bandEn, 200)
        && validString(band.bandBn, 200)
        && validString(band.color, 30)
        && validString(band.recommendationEn, 3000)
        && validString(band.recommendationBn, 3000)
      )
    );
}

async function loadConfig() {
  return AdminContentConfigModel.findOneAndUpdate(
    { id: CONFIG_ID },
    { $setOnInsert: { knowledgeCards: [], activities: [], screeningInstruments: [], safetyPrompt: '' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();
}

export const getAdminContent = async (_req, res) => {
  if (unavailable(res)) return;
  try {
    const config = await loadConfig();
    return res.json({
      knowledgeCards: config.knowledgeCards || [],
      activities: config.activities || [],
      screeningInstruments: config.screeningInstruments || [],
      safetyPrompt: config.safetyPrompt || '',
      contentInitialized: Boolean(config.contentInitialized)
    });
  } catch (error) {
    console.error('Admin content load error:', error);
    return res.status(503).json({ error: 'Admin content could not be loaded.' });
  }
};

export const patchAdminContent = async (req, res) => {
  if (unavailable(res)) return;
  const body = req.body || {};
  const update = {};

  if (body.knowledgeCards !== undefined) {
    if (!validKnowledgeCards(body.knowledgeCards)) {
      return res.status(400).json({ error: 'Knowledge card data is invalid.' });
    }
    update.knowledgeCards = body.knowledgeCards;
  }
  if (body.activities !== undefined) {
    if (!validActivities(body.activities)) {
      return res.status(400).json({ error: 'Activity data is invalid.' });
    }
    update.activities = body.activities;
  }
  if (body.screeningInstruments !== undefined) {
    if (!validScreeningInstruments(body.screeningInstruments)) {
      return res.status(400).json({ error: 'Screening tool configuration is invalid.' });
    }
    update.screeningInstruments = body.screeningInstruments;
  }
  if (body.safetyPrompt !== undefined) {
    if (!validString(body.safetyPrompt, 10000)) {
      return res.status(400).json({ error: 'Safety guidance must contain 1 to 10,000 characters.' });
    }
    update.safetyPrompt = body.safetyPrompt.trim();
  }
  if (!Object.keys(update).length) {
    return res.status(400).json({ error: 'No supported content fields were provided.' });
  }

  try {
    const config = await AdminContentConfigModel.findOneAndUpdate(
      { id: CONFIG_ID },
      { $set: { ...update, contentInitialized: true, updatedAt: new Date() } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean();
    return res.json({
      knowledgeCards: config.knowledgeCards || [],
      activities: config.activities || [],
      screeningInstruments: config.screeningInstruments || [],
      safetyPrompt: config.safetyPrompt || '',
      contentInitialized: true
    });
  } catch (error) {
    console.error('Admin content save error:', error);
    return res.status(503).json({ error: 'Admin content could not be saved.' });
  }
};

export const getPublicLibraryContent = async (_req, res) => {
  if (unavailable(res)) return;
  try {
    const config = await AdminContentConfigModel.findOne(
      { id: CONFIG_ID },
      { knowledgeCards: 1, activities: 1, screeningInstruments: 1, contentInitialized: 1, _id: 0 }
    ).lean();
    return res.json({
      knowledgeCards: config?.knowledgeCards || [],
      activities: config?.activities || [],
      screeningInstruments: config?.screeningInstruments || [],
      contentInitialized: Boolean(config?.contentInitialized)
    });
  } catch (error) {
    console.error('Public library content load error:', error);
    return res.status(503).json({ error: 'Library content is temporarily unavailable.' });
  }
};

export const getAdminAuditLog = async (_req, res) => {
  if (unavailable(res)) return;
  try {
    const events = await AdminAuditEventModel.find({}, { _id: 0, __v: 0 })
      .sort({ timestamp: -1 })
      .limit(200)
      .lean();
    return res.json({ events });
  } catch (error) {
    console.error('Admin audit log load error:', error);
    return res.status(503).json({ error: 'Audit records could not be loaded.' });
  }
};

export async function recordAdminMutation(req, res, next) {
  const methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  if (!methods.has(req.method) || !isMongoConnected) {
    return next();
  }

  res.once('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    const identity = req.adminIdentity;
    if (!identity) return;
    const parts = req.path.split('/').filter(Boolean);
    const resourceType = parts[0] || 'admin';
    const action = `${req.method} ${resourceType}`;
    AdminAuditEventModel.create({
      id: randomUUID(),
      actorId: identity.userId,
      actorRole: identity.role,
      action,
      resourceType,
      targetId: req.params.id || '',
      timestamp: new Date()
    }).catch(error => {
      console.error('Recording admin mutation audit event error:', error);
    });
  });
  return next();
}

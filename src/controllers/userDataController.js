import { createHash, randomUUID } from 'node:crypto';
import {
  ChatSessionModel,
  CheckInModel,
  isMongoConnected,
  JournalEntryModel,
  ScreeningAttemptModel,
  UserModel
} from '../models/database.js';
import { getDhakaDateTime } from '../utils/localDate.js';
import { verifyPassword } from '../utils/passwordHash.js';

const VALID_INSTRUMENTS = new Set(['phq9', 'gad7', 'burnout']);
const VALID_SLEEP_QUALITIES = new Set(['poor', 'fair', 'good', 'excellent']);
function databaseUnavailable(res) {
  if (isMongoConnected) return false;
  res.status(503).json({ error: 'MongoDB is required to store wellness records.' });
  return true;
}

function validDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function validCheckIn(data) {
  return data
    && Number.isInteger(data.mood)
    && data.mood >= 1
    && data.mood <= 5
    && typeof data.moodLabel === 'string'
    && data.moodLabel.length <= 100
    && Number.isFinite(data.sleepHours)
    && data.sleepHours >= 0
    && data.sleepHours <= 24
    && VALID_SLEEP_QUALITIES.has(data.sleepQuality)
    && Number.isInteger(data.stressLevel)
    && data.stressLevel >= 1
    && data.stressLevel <= 10
    && Number.isInteger(data.energyLevel)
    && data.energyLevel >= 1
    && data.energyLevel <= 10
    && Number.isInteger(data.focusLevel)
    && data.focusLevel >= 1
    && data.focusLevel <= 10
    && Array.isArray(data.tags)
    && data.tags.length <= 20
    && data.tags.every(tag => typeof tag === 'string' && tag.length <= 100)
    && (data.optionalNote === undefined
      || (typeof data.optionalNote === 'string' && data.optionalNote.length <= 2000));
}

function validateJournalEntry(data) {
  if (
    !data
    || typeof data.title !== 'string'
    || !data.title.trim()
    || data.title.trim().length > 200
    || typeof data.content !== 'string'
    || !data.content.trim()
    || data.content.length > 100000
    || typeof data.moodTag !== 'string'
    || data.moodTag.length > 100
    || typeof data.category !== 'string'
    || data.category.length > 100
    || (data.date !== undefined && !validDate(data.date))
    || (data.aiReflection !== undefined
      && (typeof data.aiReflection !== 'string' || data.aiReflection.length > 10000))
    || (data.revisions !== undefined
      && (!Array.isArray(data.revisions) || data.revisions.length > 50))
  ) return false;

  return (data.revisions || []).every(revision =>
    revision
    && typeof revision.title === 'string'
    && typeof revision.content === 'string'
    && revision.content.length <= 100000
    && validDate(revision.date)
    && typeof revision.moodTag === 'string'
    && typeof revision.category === 'string'
    && typeof revision.savedAt === 'string'
  );
}

function validScreening(data) {
  return data
    && VALID_INSTRUMENTS.has(data.instrumentId)
    && typeof data.instrumentTitle === 'string'
    && data.instrumentTitle.length > 0
    && data.instrumentTitle.length <= 150
    && data.answers
    && typeof data.answers === 'object'
    && !Array.isArray(data.answers)
    && Object.values(data.answers).every(answer =>
      Number.isInteger(answer) && answer >= 0 && answer <= 3
    )
    && Number.isFinite(data.totalScore)
    && data.totalScore >= 0
    && Number.isFinite(data.maxScore)
    && data.maxScore > 0
    && data.totalScore <= data.maxScore
    && typeof data.band === 'string'
    && data.band.length <= 100
    && typeof data.bandColor === 'string'
    && data.bandColor.length <= 30
    && typeof data.recommendation === 'string'
    && data.recommendation.length <= 3000
    && typeof data.flaggedSafetyQuestion === 'boolean';
}

export const getUserData = async (req, res) => {
  if (databaseUnavailable(res)) return;
  try {
    const userId = req.userIdentity.userId;
    const [checkIns, screenings, journalEntries, user] = await Promise.all([
      CheckInModel.find({ userId }).sort({ date: 1 }).lean(),
      ScreeningAttemptModel.find({ userId }).sort({ date: -1 }).lean(),
      JournalEntryModel.find({ userId }).sort({ createdAt: -1 }).lean(),
      UserModel.findOne({ id: userId }, {
        id: 1, name: 1, email: 1, phone: 1, ageBand: 1,
        preferredLanguage: 1, theme: 1, settingsUpdatedAt: 1, consent: 1, moodOptions: 1
      }).lean()
    ]);
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    return res.json({
      checkIns,
      screenings,
      journalEntries,
      preferences: {
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        ageBand: user.ageBand,
        preferredLanguage: user.preferredLanguage,
        theme: user.theme,
        settingsUpdatedAt: user.settingsUpdatedAt || '',
        consent: user.consent || {},
        moodOptions: user.moodOptions || []
      }
    });
  } catch (error) {
    console.error('User wellness data load error:', error);
    return res.status(503).json({ error: 'Wellness records could not be loaded.' });
  }
};

export const getUserProfile = async (req, res) => {
  if (databaseUnavailable(res)) return;
  try {
    const user = await UserModel.findOne({ id: req.userIdentity.userId }, {
      id: 1, name: 1, email: 1, phone: 1, ageBand: 1,
      preferredLanguage: 1, theme: 1, settingsUpdatedAt: 1, consent: 1, moodOptions: 1
    }).lean();
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    return res.json({
      preferences: {
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        ageBand: user.ageBand,
        preferredLanguage: user.preferredLanguage,
        theme: user.theme,
        settingsUpdatedAt: user.settingsUpdatedAt || '',
        consent: user.consent || {},
        moodOptions: user.moodOptions || []
      }
    });
  } catch (error) {
    console.error('User profile load error:', error);
    return res.status(503).json({ error: 'Profile settings could not be loaded.' });
  }
};

export const patchUserProfile = async (req, res) => {
  if (databaseUnavailable(res)) return;
  const body = req.body || {};
  const update = {};

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100) {
      return res.status(400).json({ error: 'Name must contain 1 to 100 characters.' });
    }
    update.name = body.name.trim();
  }
  if (body.email !== undefined) {
    if (typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) || body.email.trim().length > 254) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    update.email = body.email.trim().toLowerCase();
  }
  if (body.phone !== undefined) {
    if (typeof body.phone !== 'string' || body.phone.length > 30) {
      return res.status(400).json({ error: 'Phone number must be 30 characters or fewer.' });
    }
    update.phone = body.phone.trim();
  }
  if (body.ageBand !== undefined) {
    if (!['child_teen', 'young_adult', 'adult', 'senior'].includes(body.ageBand)) {
      return res.status(400).json({ error: 'Age group is invalid.' });
    }
    update.ageBand = body.ageBand;
  }
  if (body.preferredLanguage !== undefined) {
    if (!['bn', 'en'].includes(body.preferredLanguage)) {
      return res.status(400).json({ error: 'Preferred language is invalid.' });
    }
    update.preferredLanguage = body.preferredLanguage;
  }
  if (body.theme !== undefined) {
    if (!['light', 'dark'].includes(body.theme)) {
      return res.status(400).json({ error: 'Theme preference is invalid.' });
    }
    update.theme = body.theme;
  }
  if (body.consent !== undefined) {
    if (!body.consent || typeof body.consent !== 'object' || Array.isArray(body.consent)) {
      return res.status(400).json({ error: 'Consent settings are invalid.' });
    }
    for (const key of ['aiMemoryConsent', 'analyticsConsent']) {
      if (body.consent[key] !== undefined && typeof body.consent[key] !== 'boolean') {
        return res.status(400).json({ error: 'Consent settings are invalid.' });
      }
      if (body.consent[key] !== undefined) update[`consent.${key}`] = body.consent[key];
    }
    update['consent.lastUpdated'] = new Date().toISOString();
  }
  if (body.moodOptions !== undefined) {
    if (
      !Array.isArray(body.moodOptions)
      || body.moodOptions.length > 40
      || body.moodOptions.some(item => typeof item !== 'string' || !item.trim() || item.trim().length > 60)
    ) {
      return res.status(400).json({ error: 'Mood options are invalid.' });
    }
    update.moodOptions = [...new Set(body.moodOptions.map(item => item.trim()))];
  }
  if (!Object.keys(update).length) {
    return res.status(400).json({ error: 'No supported profile fields were provided.' });
  }
  update.settingsUpdatedAt = new Date().toISOString();

  const userId = req.userIdentity.userId;
  try {
    if (update.email) {
      const emailInUse = await UserModel.exists({ email: update.email, id: { $ne: userId } });
      if (emailInUse) return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const user = await UserModel.findOneAndUpdate(
      { id: userId },
      { $set: update },
      { returnDocument: 'after', projection: { password: 0, recoveryQuestions: 0, _id: 0 } }
    ).lean();
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    return res.json({ user });
  } catch (error) {
    console.error('Updating user profile error:', error);
    if (error?.code === 11000) return res.status(409).json({ error: 'An account with this email already exists.' });
    return res.status(503).json({ error: 'Profile settings could not be saved.' });
  }
};

function validChatSessions(sessions) {
  return Array.isArray(sessions)
    && sessions.length <= 100
    && sessions.every(session =>
      session
      && typeof session.id === 'string'
      && session.id.length > 0
      && session.id.length <= 100
      && typeof session.title === 'string'
      && session.title.length <= 120
      && Number.isFinite(session.updatedAt)
      && Array.isArray(session.messages)
      && session.messages.length <= 300
      && session.messages.every(message =>
        message
        && typeof message.id === 'string'
        && message.id.length > 0
        && message.id.length <= 100
        && ['user', 'assistant', 'system'].includes(message.role)
        && typeof message.content === 'string'
        && message.content.length <= 12000
        && typeof message.timestamp === 'string'
        && message.timestamp.length <= 80
        && (message.isCrisis === undefined || typeof message.isCrisis === 'boolean')
        && (message.source === undefined || (typeof message.source === 'string' && message.source.length <= 100))
      )
      && session.messages.reduce((total, message) => total + message.content.length, 0) <= 1000000
    );
}

export const getUserChatSessions = async (req, res) => {
  if (databaseUnavailable(res)) return;
  try {
    const sessions = await ChatSessionModel.find({ userId: req.userIdentity.userId })
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ sessions });
  } catch (error) {
    console.error('Loading private chat sessions error:', error);
    return res.status(503).json({ error: 'Private chat history could not be loaded.' });
  }
};

export const putUserChatSessions = async (req, res) => {
  if (databaseUnavailable(res)) return;
  const sessions = req.body?.sessions;
  if (!validChatSessions(sessions)) {
    return res.status(400).json({ error: 'Chat history is invalid or exceeds storage limits.' });
  }

  const userId = req.userIdentity.userId;
  try {
    if (sessions.length) {
      await ChatSessionModel.bulkWrite(sessions.map(session => ({
        updateOne: {
          filter: { userId, id: session.id },
          update: {
            $set: {
              title: session.title.trim().slice(0, 120) || 'Conversation',
              updatedAt: session.updatedAt,
              messages: session.messages.map(message => ({
                id: message.id,
                role: message.role,
                content: message.content,
                timestamp: message.timestamp,
                ...(message.isCrisis === undefined ? {} : { isCrisis: message.isCrisis }),
                ...(message.source === undefined ? {} : { source: message.source })
              }))
            },
            $setOnInsert: { userId, id: session.id }
          },
          upsert: true
        }
      })));
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Saving private chat sessions error:', error);
    return res.status(503).json({ error: 'Private chat history could not be saved.' });
  }
};

export const deleteUserAccount = async (req, res) => {
  if (databaseUnavailable(res)) return;
  if (typeof req.body?.password !== 'string' || !req.body.password) {
    return res.status(400).json({ error: 'Enter your current password to delete the account.' });
  }
  try {
    const user = await UserModel.findOne({ id: req.userIdentity.userId });
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    const verification = await verifyPassword(req.body.password, user.password);
    if (!verification.matches) return res.status(401).json({ error: 'The current password is incorrect.' });

    const userId = req.userIdentity.userId;
    await Promise.all([
      CheckInModel.deleteMany({ userId }),
      ScreeningAttemptModel.deleteMany({ userId }),
      JournalEntryModel.deleteMany({ userId }),
      ChatSessionModel.deleteMany({ userId })
    ]);
    await UserModel.deleteOne({ id: userId });
    return res.json({ success: true });
  } catch (error) {
    console.error('Deleting user account error:', error);
    return res.status(503).json({ error: 'Account data could not be deleted.' });
  }
};

export const putUserCheckIn = async (req, res) => {
  if (databaseUnavailable(res)) return;
  const checkIn = req.body;
  if (!validCheckIn(checkIn)) {
    return res.status(400).json({ error: 'Check-in details are invalid.' });
  }

  const now = new Date();
  const localTime = getDhakaDateTime(now);
  if (localTime.hour < 10) {
    return res.status(409).json({
      error: 'A check-in can be submitted from 10:00 AM until midnight Bangladesh time.'
    });
  }

  try {
    const saved = await CheckInModel.findOneAndUpdate(
      { userId: req.userIdentity.userId, date: localTime.date },
      {
        $set: {
          mood: checkIn.mood,
          moodLabel: checkIn.moodLabel.trim(),
          sleepHours: checkIn.sleepHours,
          sleepQuality: checkIn.sleepQuality,
          stressLevel: checkIn.stressLevel,
          energyLevel: checkIn.energyLevel,
          focusLevel: checkIn.focusLevel,
          tags: checkIn.tags,
          optionalNote: checkIn.optionalNote?.trim() || '',
          updatedAt: now
        },
        $setOnInsert: {
          id: `chk_${randomUUID()}`,
          createdAt: now
        }
      },
      { upsert: true, returnDocument: 'after', runValidators: true }
    ).lean();
    return res.json({ checkIn: saved });
  } catch (error) {
    console.error('Saving check-in error:', error);
    return res.status(503).json({ error: 'Check-in could not be saved.' });
  }
};

export const postUserScreening = async (req, res) => {
  if (databaseUnavailable(res)) return;
  const attempt = req.body;
  if (!validScreening(attempt)) {
    return res.status(400).json({ error: 'Screening result is invalid.' });
  }

  const userId = req.userIdentity.userId;
  const localDate = getDhakaDateTime().date;
  try {
    const latestAttempt = await ScreeningAttemptModel.findOne({
      userId,
      instrumentId: attempt.instrumentId
    }).sort({ date: -1, createdAt: -1 }).lean();

    if (latestAttempt) {
      const nextDate = new Date(`${latestAttempt.date}T00:00:00.000Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 7);
      if (new Date(`${localDate}T00:00:00.000Z`) < nextDate) {
        return res.status(409).json({
          error: `This test is available again on ${nextDate.toISOString().slice(0, 10)}.`
        });
      }
    }

    const saved = await ScreeningAttemptModel.create({
      id: `scr_${randomUUID()}`,
      userId,
      instrumentId: attempt.instrumentId,
      instrumentTitle: attempt.instrumentTitle.trim(),
      date: localDate,
      answers: attempt.answers,
      totalScore: attempt.totalScore,
      maxScore: attempt.maxScore,
      band: attempt.band,
      bandColor: attempt.bandColor,
      recommendation: attempt.recommendation,
      flaggedSafetyQuestion: attempt.flaggedSafetyQuestion,
      createdAt: new Date()
    });
    return res.status(201).json({ screening: saved.toObject() });
  } catch (error) {
    console.error('Saving screening result error:', error);
    if (error?.code === 11000) {
      return res.status(409).json({
        error: 'This test has already been completed today.'
      });
    }
    return res.status(503).json({ error: 'Screening result could not be saved.' });
  }
};

export const postUserJournalEntry = async (req, res) => {
  if (databaseUnavailable(res)) return;
  if (!validateJournalEntry(req.body)) {
    return res.status(400).json({ error: 'Journal entry is invalid.' });
  }

  const now = new Date().toISOString();
  try {
    const entry = await JournalEntryModel.create({
      id: `jrn_${randomUUID()}`,
      userId: req.userIdentity.userId,
      title: req.body.title.trim(),
      content: req.body.content.trim(),
      date: getDhakaDateTime().date,
      moodTag: req.body.moodTag.trim(),
      category: req.body.category.trim(),
      createdAt: now,
      updatedAt: now
    });
    return res.status(201).json({ entry: entry.toObject() });
  } catch (error) {
    console.error('Saving journal entry error:', error);
    return res.status(503).json({ error: 'Journal entry could not be saved.' });
  }
};

export const patchUserJournalEntry = async (req, res) => {
  if (databaseUnavailable(res)) return;
  if (!validateJournalEntry(req.body)) {
    return res.status(400).json({ error: 'Journal entry is invalid.' });
  }

  try {
    const updated = await JournalEntryModel.findOneAndUpdate(
      { id: req.params.id, userId: req.userIdentity.userId },
      {
        $set: {
          title: req.body.title.trim(),
          content: req.body.content.trim(),
          date: req.body.date || getDhakaDateTime().date,
          moodTag: req.body.moodTag.trim(),
          category: req.body.category.trim(),
          revisions: req.body.revisions || [],
          updatedAt: new Date().toISOString(),
          ...(req.body.aiReflection === undefined
            ? {}
            : { aiReflection: req.body.aiReflection })
        },
        ...(req.body.aiReflection === undefined ? { $unset: { aiReflection: 1 } } : {})
      },
      { returnDocument: 'after', runValidators: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Journal entry not found.' });
    return res.json({ entry: updated });
  } catch (error) {
    console.error('Updating journal entry error:', error);
    return res.status(503).json({ error: 'Journal entry could not be updated.' });
  }
};

export const deleteUserJournalEntry = async (req, res) => {
  if (databaseUnavailable(res)) return;
  try {
    const deleted = await JournalEntryModel.findOneAndDelete({
      id: req.params.id,
      userId: req.userIdentity.userId
    });
    if (!deleted) return res.status(404).json({ error: 'Journal entry not found.' });
    return res.json({ success: true });
  } catch (error) {
    console.error('Deleting journal entry error:', error);
    return res.status(503).json({ error: 'Journal entry could not be deleted.' });
  }
};

export const postUserLocalDataMigration = async (req, res) => {
  if (databaseUnavailable(res)) return;
  const { checkIns, screenings, journalEntries } = req.body || {};
  if (
    !Array.isArray(checkIns)
    || checkIns.length > 2000
    || !Array.isArray(screenings)
    || screenings.length > 2000
    || !Array.isArray(journalEntries)
    || journalEntries.length > 2000
  ) {
    return res.status(400).json({ error: 'Local record collections are invalid.' });
  }

  const userId = req.userIdentity.userId;
  try {
    const checkInOps = checkIns.filter(validCheckIn).filter(item => validDate(item.date)).map(item => ({
      updateOne: {
        filter: { userId, date: item.date },
        update: {
          $setOnInsert: {
            id: `chk_${randomUUID()}`,
            userId,
            date: item.date,
            mood: item.mood,
            moodLabel: item.moodLabel,
            sleepHours: item.sleepHours,
            sleepQuality: item.sleepQuality,
            stressLevel: item.stressLevel,
            energyLevel: item.energyLevel,
            focusLevel: item.focusLevel,
            tags: item.tags,
            optionalNote: item.optionalNote,
            createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
            updatedAt: item.updatedAt ? new Date(item.updatedAt) : new Date()
          }
        },
        upsert: true
      }
    }));

    const screeningOps = screenings.filter(validScreening).filter(item => validDate(item.date)).map(item => ({
      updateOne: {
        filter: { userId, instrumentId: item.instrumentId, date: item.date },
        update: {
          $setOnInsert: {
            ...item,
            id: `scr_${randomUUID()}`,
            userId,
            createdAt: item.createdAt ? new Date(item.createdAt) : new Date()
          }
        },
        upsert: true
      }
    }));

    const validJournalEntries = journalEntries.filter(validateJournalEntry);
    const suppliedJournalIds = validJournalEntries
      .map(item => item.id)
      .filter(id => typeof id === 'string' && id.length > 0 && id.length <= 100);
    const existingJournalIds = await JournalEntryModel.find(
      { id: { $in: suppliedJournalIds } },
      { id: 1, userId: 1, _id: 0 }
    ).lean();
    const existingJournalIdsById = new Map(existingJournalIds.map(entry => [entry.id, entry.userId]));
    const journalOps = validJournalEntries.map(item => {
      const suppliedId = typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100
        ? item.id
        : '';
      const id = suppliedId && existingJournalIdsById.get(suppliedId) === userId
        ? suppliedId
        : suppliedId && !existingJournalIdsById.has(suppliedId)
          ? suppliedId
          : `jrn_mig_${createHash('sha256').update(`${userId}:${suppliedId || JSON.stringify(item)}`).digest('hex')}`;
      return {
        updateOne: {
          filter: { userId, id },
          update: {
            $setOnInsert: {
              ...item,
              id,
              userId,
              createdAt: item.createdAt || new Date().toISOString(),
              updatedAt: item.updatedAt || new Date().toISOString()
            }
          },
          upsert: true
        }
      };
    });

    await Promise.all([
      ...(checkInOps.length ? [CheckInModel.bulkWrite(checkInOps)] : []),
      ...(screeningOps.length ? [ScreeningAttemptModel.bulkWrite(screeningOps)] : []),
      ...(journalOps.length ? [JournalEntryModel.bulkWrite(journalOps)] : [])
    ]);
    return res.json({ success: true });
  } catch (error) {
    console.error('Migrating local wellness data error:', error);
    return res.status(503).json({ error: 'Local records could not be migrated.' });
  }
};

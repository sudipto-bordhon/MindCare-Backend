
import mongoose from 'mongoose';
import { INITIAL_CRISIS_HELPLINES } from '../../crisisHelplines.js';
import { ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD } from '../config.js';
import { hashPassword } from '../utils/passwordHash.js';

// MongoDB Configuration

const MONGODB_URI = process.env.MONGODB_URI || '';

export let isMongoConnected = false;

// MongoDB Connection - Vercel Optimized

export async function connectDB() {
  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI is not configured.');
  }

  // Reuse existing connection
  if (mongoose.connection.readyState === 1) {
    isMongoConnected = true;
    await clearLegacyCustomAIProviderConfig();
    return mongoose.connection;
  }

  // Reuse pending connection
  if (globalThis.mongooseConnectionPromise) {
    await globalThis.mongooseConnectionPromise;
    isMongoConnected = true;
    await clearLegacyCustomAIProviderConfig();
    return mongoose.connection;
  }

  try {
    globalThis.mongooseConnectionPromise = mongoose.connect(
      MONGODB_URI,
      {
        serverSelectionTimeoutMS: 15000,
        connectTimeoutMS: 10000,
        maxPoolSize: 10,
        minPoolSize: 0,
        retryWrites: true
      }
    );

    await globalThis.mongooseConnectionPromise;

    isMongoConnected = true;

    console.log('MongoDB Atlas connected successfully.yess');

    await seedDefaultUsers();
    await clearLegacyCustomAIProviderConfig();

    return mongoose.connection;

  } catch (error) {
    isMongoConnected = false;
    globalThis.mongooseConnectionPromise = null;

    console.error('MongoDB connection error:', {
      name: error.name,
      message: error.message
    });

    throw error;
  }
}
// Reuse existing models safely and preserve their collection names.
function getModel(name, schema) {
  const existing = mongoose.models[name];
  return existing || mongoose.model(name, schema);
}

// User Model

const userSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  recoveryQuestions: {
    type: [{
      question: { type: String, required: true },
      answerSalt: { type: String, required: true },
      answerHash: { type: String, required: true }
    }],
    default: []
  },
  phone: { type: String },
  ageBand: { type: String, default: 'adult' },
  preferredLanguage: { type: String, default: 'bn' },
  theme: { type: String, default: 'light' },
  settingsUpdatedAt: { type: String, default: '' },
  consent: {
    aiMemoryConsent: { type: Boolean, default: false },
    analyticsConsent: { type: Boolean, default: false },
    lastUpdated: { type: String, default: '' }
  },
  moodOptions: { type: [String], default: [] },
  role: { type: String, default: 'user' },
  streakDays: { type: Number, default: 1 },
  createdAt: {
    type: String,
    default: () => new Date().toISOString().split('T')[0]
  }
});

export const UserModel = getModel('User', userSchema);

const chatMessageSchema = new mongoose.Schema({
  id: { type: String, required: true },
  role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
  content: { type: String, required: true, maxlength: 12000 },
  timestamp: { type: String, required: true },
  isCrisis: { type: Boolean },
  source: { type: String }
}, { _id: false });

const chatSessionSchema = new mongoose.Schema({
  id: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  title: { type: String, required: true, maxlength: 120 },
  updatedAt: { type: Number, required: true },
  messages: { type: [chatMessageSchema], default: [] }
});
chatSessionSchema.index({ userId: 1, id: 1 }, { unique: true });
chatSessionSchema.index({ userId: 1, updatedAt: -1, id: 1 });

export const ChatSessionModel = getModel('ChatSession', chatSessionSchema);

const supportChatMessageEditSchema = new mongoose.Schema({
  content: { type: String, required: true, maxlength: 4000 },
  editedAt: { type: Date, required: true },
  editorId: { type: String, required: true },
  editorName: { type: String, required: true, maxlength: 120 }
}, { _id: false });

const supportChatMessageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  senderId: { type: String, required: true },
  senderRole: { type: String, enum: ['user', 'admin', 'super_admin'], required: true },
  senderName: { type: String, required: true, maxlength: 120 },
  content: { type: String, required: true, maxlength: 4000 },
  createdAt: { type: Date, required: true, default: Date.now },
  updatedAt: { type: Date },
  readByUserAt: { type: Date },
  readByAdminAt: { type: Date },
  edits: { type: [supportChatMessageEditSchema], default: [] }
});
supportChatMessageSchema.index({ userId: 1, createdAt: 1, id: 1 });
supportChatMessageSchema.index({ createdAt: -1, id: -1 });

export const SupportChatMessageModel = getModel(
  'SupportChatMessage',
  supportChatMessageSchema
);

const adminContentConfigSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  knowledgeCards: { type: [mongoose.Schema.Types.Mixed], default: [] },
  activities: { type: [mongoose.Schema.Types.Mixed], default: [] },
  screeningInstruments: { type: [mongoose.Schema.Types.Mixed], default: [] },
  safetyPrompt: { type: String, default: '' },
  contentInitialized: { type: Boolean, default: false },
  updatedAt: { type: Date, default: Date.now }
});

export const AdminContentConfigModel = getModel('AdminContentConfig', adminContentConfigSchema);

const adminAuditEventSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  actorId: { type: String, required: true },
  actorRole: { type: String, required: true },
  action: { type: String, required: true },
  resourceType: { type: String, required: true },
  targetId: { type: String, default: '' },
  timestamp: { type: Date, required: true, default: Date.now }
});
adminAuditEventSchema.index({ timestamp: -1 });

export const AdminAuditEventModel = getModel('AdminAuditEvent', adminAuditEventSchema);

const checkInSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  date: { type: String, required: true },
  mood: { type: Number, required: true },
  moodLabel: { type: String, required: true },
  sleepHours: { type: Number, required: true },
  sleepQuality: { type: String, required: true },
  stressLevel: { type: Number, required: true },
  energyLevel: { type: Number, required: true },
  focusLevel: { type: Number, required: true },
  tags: { type: [String], default: [] },
  optionalNote: { type: String },
  createdAt: { type: Date, required: true },
  updatedAt: { type: Date, required: true }
});
checkInSchema.index({ userId: 1, date: 1 }, { unique: true });

export const CheckInModel = getModel('CheckIn', checkInSchema);

const screeningAttemptSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  instrumentId: { type: String, required: true },
  instrumentTitle: { type: String, required: true },
  date: { type: String, required: true },
  answers: { type: mongoose.Schema.Types.Mixed, required: true },
  totalScore: { type: Number, required: true },
  maxScore: { type: Number, required: true },
  band: { type: String, required: true },
  bandColor: { type: String, required: true },
  recommendation: { type: String, required: true },
  flaggedSafetyQuestion: { type: Boolean, default: false },
  createdAt: { type: Date, required: true }
});
screeningAttemptSchema.index(
  { userId: 1, instrumentId: 1, date: 1 },
  { unique: true }
);

export const ScreeningAttemptModel = getModel(
  'ScreeningAttempt',
  screeningAttemptSchema
);

const journalRevisionSchema = new mongoose.Schema({
  title: { type: String, required: true },
  content: { type: String, required: true },
  date: { type: String, required: true },
  moodTag: { type: String, required: true },
  category: { type: String, required: true },
  aiReflection: { type: String },
  savedAt: { type: String, required: true }
}, { _id: false });

const journalEntrySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  title: { type: String, required: true },
  content: { type: String, required: true },
  date: { type: String, required: true },
  moodTag: { type: String, required: true },
  category: { type: String, required: true },
  aiReflection: { type: String },
  revisions: { type: [journalRevisionSchema], default: [] },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true }
});

export const JournalEntryModel = getModel('JournalEntry', journalEntrySchema);

// Ambient Soundscape Model

const soundscapeSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  titleEn: { type: String, required: true },
  titleBn: { type: String, required: true },
  audioFileName: { type: String },
  contentType: { type: String },
  audioData: { type: Buffer, select: false },
  audioCloudinaryId: { type: String },
  audioUrl: { type: String },
  pendingCloudinaryDeletions: {
    type: [{
      publicId: { type: String, required: true },
      resourceType: {
        type: String,
        enum: ['image', 'video', 'raw'],
        required: true
      }
    }],
    default: []
  },
  soundType: {
    type: String,
    enum: ['rain', 'ocean', 'forest', 'birds', 'whitenoise']
  },
  createdAt: { type: Date, default: Date.now }
});

export const SoundscapeModel = getModel(
  'AmbientSoundscape',
  soundscapeSchema
);

export const BUILT_IN_SOUND_TYPES = {
  rain: 'rain',
  ocean: 'ocean',
  forest: 'forest',
  birds: 'birds',
  whitenoise: 'whitenoise'
};

// About Team Member Model

const aboutTeamMemberSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, default: '' },
  phone: { type: String, default: '' },
  position: { type: String, default: '' },
  university: { type: String, default: '' },
  socialLinks: {
    facebook: { type: String, default: '' },
    linkedin: { type: String, default: '' },
    instagram: { type: String, default: '' },
    twitter: { type: String, default: '' }
  },
  imageContentType: { type: String },
  imageData: { type: Buffer, select: false },
  imageCloudinaryId: { type: String },
  imageUrl: { type: String },
  cvFileName: { type: String },
  cvContentType: { type: String },
  cvData: { type: Buffer, select: false },
  cvCloudinaryId: { type: String },
  cvUrl: { type: String },
  pendingCloudinaryDeletions: {
    type: [{
      publicId: { type: String, required: true },
      resourceType: {
        type: String,
        enum: ['image', 'video', 'raw'],
        required: true
      }
    }],
    default: []
  },
  updatedAt: { type: Date, default: Date.now }
});

export const AboutTeamMemberModel = getModel(
  'AboutTeamMember',
  aboutTeamMemberSchema
);

// About Team Configuration

export const DEFAULT_ABOUT_TEAM_MEMBER_IDS = [
  'member-1',
  'member-2',
  'member-3'
];

const aboutTeamConfigSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  memberIds: { type: [String], default: [] }
});

export const AboutTeamConfigModel = getModel(
  'AboutTeamConfig',
  aboutTeamConfigSchema
);

// Crisis Helpline Configuration

const crisisHelplineSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    nameEn: { type: String, default: '' },
    nameBn: { type: String, default: '' },
    descriptionEn: { type: String, default: '' },
    descriptionBn: { type: String, default: '' },
    phone: { type: String, required: true }
  },
  { _id: false }
);

const crisisHelplineConfigSchema =
  new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    helplines: { type: [crisisHelplineSchema], default: [] }
  });

export const CrisisHelplineConfigModel =
  getModel(
    'CrisisHelplineConfig',
    crisisHelplineConfigSchema
  );

// Donation Settings

export const DEFAULT_DONATION_SETTINGS = {
  bkashNumber: '01795398332',
  enabled: true
};

const donationSettingsSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  bkashNumber: {
    type: String,
    required: true,
    default: DEFAULT_DONATION_SETTINGS.bkashNumber
  },
  enabled: {
    type: Boolean,
    default: DEFAULT_DONATION_SETTINGS.enabled
  },
  changeHistory: {
    type: [{
      adminId: { type: String, required: true },
      adminName: { type: String, required: true },
      adminEmail: { type: String, required: true },
      previousBkashNumber: { type: String, required: true },
      bkashNumber: { type: String, required: true },
      previousEnabled: { type: Boolean, required: true },
      enabled: { type: Boolean, required: true },
      changedAt: { type: Date, required: true }
    }],
    default: []
  }
});

export const DonationSettingsModel = getModel(
  'DonationSettings',
  donationSettingsSchema
);

// Global website color palette

export const DEFAULT_SITE_THEME = {
  presetId: 'mindful-garden',
  primaryColor: '#059669',
  secondaryColor: '#0f766e',
  accentColor: '#0e7490',
  surfaceColor: '#f2f8f5'
};

const siteThemeSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  presetId: { type: String, required: true, default: DEFAULT_SITE_THEME.presetId },
  primaryColor: { type: String, required: true, default: DEFAULT_SITE_THEME.primaryColor },
  secondaryColor: { type: String, required: true, default: DEFAULT_SITE_THEME.secondaryColor },
  accentColor: { type: String, required: true, default: DEFAULT_SITE_THEME.accentColor },
  surfaceColor: { type: String, required: true, default: DEFAULT_SITE_THEME.surfaceColor },
  updatedAt: { type: Date, default: Date.now }
});

export const SiteThemeModel = getModel('SiteTheme', siteThemeSchema);

// AI Provider Key Configuration

const encryptedAIKeySchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    encryptedKey: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    lastFour: { type: String, required: true }
  },
  { _id: false }
);

const aiProviderKeyConfigSchema =
  new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    geminiKeys: { type: [encryptedAIKeySchema], default: [] },
    openaiKeys: { type: [encryptedAIKeySchema], default: [] },
    groqKeys: { type: [encryptedAIKeySchema], default: [] },
    useGeminiEnvironmentKeys: { type: Boolean, default: true },
    useOpenAIEnvironmentKeys: { type: Boolean, default: true },
    useGroqEnvironmentKeys: { type: Boolean, default: true },
    preferredGeminiKeyId: { type: String },
    preferredOpenAIKeyId: { type: String },
    preferredGroqKeyId: { type: String }
  });

export const AIProviderKeyConfigModel =
  getModel(
    'AIProviderKeyConfig',
    aiProviderKeyConfigSchema
  );

let legacyCustomAIProviderConfigCleared = false;

async function clearLegacyCustomAIProviderConfig() {
  if (legacyCustomAIProviderConfigCleared) return;
  const result = await AIProviderKeyConfigModel.collection.updateMany(
    { customProviders: { $exists: true } },
    { $unset: { customProviders: '' } }
  );
  if (result.modifiedCount > 0) {
    console.info(`Removed legacy custom AI provider configuration from ${result.modifiedCount} record(s).`);
  }
  legacyCustomAIProviderConfigCleared = true;
}

// About Team Helper

export async function getAboutTeamMemberIds() {
  const config = await AboutTeamConfigModel.findOneAndUpdate(
    { id: 'about-team' },
    { $setOnInsert: { memberIds: DEFAULT_ABOUT_TEAM_MEMBER_IDS } },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true
    }
  ).lean();

  return config?.memberIds || DEFAULT_ABOUT_TEAM_MEMBER_IDS;
}

// Crisis Helpline Helper

export async function loadCrisisHelplines() {
  const config = await CrisisHelplineConfigModel.findOneAndUpdate(
    { id: 'crisis-helplines' },
    { $setOnInsert: { helplines: INITIAL_CRISIS_HELPLINES } },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true
    }
  ).lean();

  return config?.helplines || [];
}

// Donation Settings Helper

export async function loadDonationSettings() {
  const settings = await DonationSettingsModel.findOneAndUpdate(
    { id: 'donations' },
    { $setOnInsert: DEFAULT_DONATION_SETTINGS },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true
    }
  ).lean();

  if (!settings) {
    throw new Error('Donation settings could not be loaded.');
  }

  return {
    ...settings,
    changeHistory: settings.changeHistory || []
  };
}

export async function loadSiteTheme() {
  const theme = await SiteThemeModel.findOne({ id: 'site-theme' }).lean();
  if (!theme) return { ...DEFAULT_SITE_THEME };

  const { id, _id, __v, updatedAt, ...publicTheme } = theme;
  return publicTheme;
}

// In-memory Fallback and Seed Accounts

export const memoryUsers = [
  {
    id: 'user_system_admin',
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    phone: '+880 1819 876543',
    ageBand: 'adult',
    preferredLanguage: 'en',
    theme: 'light',
    role: 'super_admin',
    streakDays: 0,
    createdAt: new Date().toISOString().split('T')[0]
  }
];

// Seed Initial Users into MongoDB

async function seedDefaultUsers() {
  if (!isMongoConnected) return;

  try {
    for (const user of memoryUsers) {
      if (user.email === ADMIN_EMAIL) {
        const existingAdmin = await UserModel.findOne({ email: ADMIN_EMAIL }).select('_id').lean();
        if (!existingAdmin) {
          await UserModel.create({
            ...user,
            password: await hashPassword(ADMIN_PASSWORD),
            role: 'super_admin'
          });
        } else {
          await UserModel.updateOne(
            { email: ADMIN_EMAIL },
            { $set: { role: 'super_admin' } }
          );
        }
      } else {
        const existing = await UserModel.findOne({
          email: user.email.toLowerCase()
        });

        if (!existing) {
          await UserModel.create({
            ...user,
            password: await hashPassword(user.password)
          });
        }
      }
    }

    console.log(
      `Default users seeded in MongoDB. System admin: ${ADMIN_EMAIL}`
    );
  } catch (err) {
    console.warn(
      'Notice: Error seeding default users in MongoDB:',
      err
    );
  }
}

// MongoDB Connection

/* if (MONGODB_URI) {
  mongoose
    .connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 5000
    })
    .then(() => {
      isMongoConnected = true;

      console.log('MongoDB successfully connected to Atlas cluster!');

      void seedDefaultUsers();
    })
    .catch((err) => {
      isMongoConnected = false;

      console.warn(
        'MongoDB connection failed; using the in-memory fallback. Check MONGODB_URI, Node.js DNS/network access, and the Atlas IP access list:',
        err.message
      );
    });
} else {
  console.warn(
    'MongoDB URI is not configured; running with the in-memory database.'
  );
} */

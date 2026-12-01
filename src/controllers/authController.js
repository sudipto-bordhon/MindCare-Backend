
import crypto from 'node:crypto';
import { promisify } from 'node:util';

import { ADMIN_EMAIL, ADMIN_NAME, ADMIN_SESSION_SECRET } from '../config.js';

import {
  UserModel,
  isMongoConnected,
  memoryUsers
} from '../models/database.js';
import { createUserToken } from '../middleware/userAuth.js';
import { hashPassword, verifyPassword } from '../utils/passwordHash.js';

const scrypt = promisify(crypto.scrypt);
const RECOVERY_QUESTION_COUNT = 3;

function normalizeRecoveryAnswer(answer) {
  return answer.trim().toLowerCase();
}

async function hashRecoveryAnswer(answer) {
  const answerSalt = crypto.randomBytes(16).toString('hex');
  const answerHash = await scrypt(
    normalizeRecoveryAnswer(answer),
    answerSalt,
    64
  );

  return { answerSalt, answerHash: answerHash.toString('hex') };
}

async function verifyRecoveryAnswer(answer, recoveryQuestion) {
  if (!answer.trim()) return false;

  const candidateHash = await scrypt(
    normalizeRecoveryAnswer(answer),
    recoveryQuestion.answerSalt,
    64
  );
  const storedHash = Buffer.from(recoveryQuestion.answerHash, 'hex');

  return candidateHash.length === storedHash.length
    && crypto.timingSafeEqual(candidateHash, storedHash);
}

function findMemoryUser(email) {
  return memoryUsers.find(user => user.email.toLowerCase() === email);
}

export const getAuthDemoUsers = (_req, res) => {
  res.json({
    demoAccounts: [
      {
        name: 'Sudipto Bordhon',
        email: 'sudipto@mindcare.app',
        password: 'mindcare123',
        role: 'user',
        badge: 'Regular User (14-Day History)',
        ageBand: 'adult'
      },
      {
        name: ADMIN_NAME,
        email: ADMIN_EMAIL,
        role: 'super_admin',
        badge: 'System Administrator',
        ageBand: 'adult'
      }
    ]
  });
};


export const postAuthRegister = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      ageBand = 'adult',
      preferredLanguage = 'bn',
      phone,
      recoveryQuestions
    } = req.body;

    if (
      typeof name !== 'string'
      || !name.trim()
      || typeof email !== 'string'
      || !email.trim()
      || typeof password !== 'string'
      || !password.trim()
      || password.trim().length > 1024
    ) {
      return res.status(400).json({
        error: 'Name, email, and password are required.'
      });
    }

    if (
      !Array.isArray(recoveryQuestions)
      || recoveryQuestions.length !== RECOVERY_QUESTION_COUNT
      || recoveryQuestions.some(item =>
        !item
        || typeof item.question !== 'string'
        || typeof item.answer !== 'string'
        || !item.question.trim()
        || !item.answer.trim()
        || item.question.trim().length > 200
        || item.answer.trim().length > 200
      )
    ) {
      return res.status(400).json({
        error: 'Please provide three recovery questions and answers (maximum 200 characters each).'
      });
    }

    const cleanRecoveryQuestions = await Promise.all(
      recoveryQuestions.map(async item => ({
        question: item.question.trim(),
        ...await hashRecoveryAnswer(item.answer)
      }))
    );

    const cleanEmail = email.trim().toLowerCase();

    // Check if user exists
    if (isMongoConnected) {
      const existing = await UserModel.findOne({
        email: cleanEmail
      });

      if (existing) {
        return res.status(409).json({
          error: 'An account with this email already exists. Please sign in.'
        });
      }

    } else {
      const existingMem = memoryUsers.find(
        u => u.email.toLowerCase() === cleanEmail
      );

      if (existingMem) {
        return res.status(409).json({
          error: 'An account with this email already exists. Please sign in.'
        });
      }
    }

    const newUserObj = {
      id: 'usr_' + Date.now(),
      name: name.trim(),
      email: cleanEmail,
      password: await hashPassword(password.trim()),
      recoveryQuestions: cleanRecoveryQuestions,
      phone: phone || '',
      ageBand,
      preferredLanguage,
      theme: 'light',
      role: 'user',
      streakDays: 0,
      createdAt: new Date().toISOString().split('T')[0]
    };

    if (isMongoConnected) {
      await UserModel.create(newUserObj);
    }

    // Always sync in-memory for zero latency
    memoryUsers.push(newUserObj);

    // Exclude password in response
    const {
      password: _password,
      recoveryQuestions: _recoveryQuestions,
      ...safeUser
    } = newUserObj;
    safeUser.userToken = createUserToken(newUserObj);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      user: safeUser,
      database: isMongoConnected ? 'MongoDB' : 'Memory'
    });

  } catch (error) {
    console.error('Registration error:', error);

    res.status(500).json({
      error: 'Server error creating account. Please try again.'
    });
  }
};

export const postAuthRecoveryQuestions = async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email is required.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    let recoveryQuestions = null;

    if (isMongoConnected) {
      const dbUser = await UserModel.findOne({ email: cleanEmail })
        .select('recoveryQuestions')
        .lean();
      recoveryQuestions = dbUser?.recoveryQuestions;
    }

    if (!recoveryQuestions?.length) {
      recoveryQuestions = findMemoryUser(cleanEmail)?.recoveryQuestions;
    }

    if (!recoveryQuestions || recoveryQuestions.length !== RECOVERY_QUESTION_COUNT) {
      return res.status(404).json({
        error: 'No recovery questions are configured for this account.'
      });
    }

    return res.json({
      success: true,
      questions: recoveryQuestions.map(item => item.question)
    });
  } catch (error) {
    console.error('Loading recovery questions error:', error);
    return res.status(500).json({
      error: 'Unable to load recovery questions. Please try again.'
    });
  }
};

export const postAuthResetPassword = async (req, res) => {
  try {
    const { email, answers, newPassword } = req.body;
    if (
      typeof email !== 'string'
      || !email.trim()
      || !Array.isArray(answers)
      || answers.length !== RECOVERY_QUESTION_COUNT
      || typeof newPassword !== 'string'
      || !newPassword.trim()
      || newPassword.trim().length > 1024
    ) {
      return res.status(400).json({
        error: 'Email, three answers, and a new password are required.'
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    let user = null;
    let isDatabaseUser = false;

    if (isMongoConnected) {
      user = await UserModel.findOne({ email: cleanEmail });
      isDatabaseUser = Boolean(user);
    }

    if (!user) user = findMemoryUser(cleanEmail);

    const recoveryQuestions = user?.recoveryQuestions;
    if (!recoveryQuestions || recoveryQuestions.length !== RECOVERY_QUESTION_COUNT) {
      return res.status(404).json({
        error: 'No recovery questions are configured for this account.'
      });
    }

    const matches = await Promise.all(
      recoveryQuestions.map((item, index) =>
        verifyRecoveryAnswer(
          typeof answers[index] === 'string' ? answers[index] : '',
          item
        )
      )
    );

    if (matches.filter(Boolean).length < 2) {
      return res.status(401).json({
        error: 'At least two recovery answers must be correct.'
      });
    }

    if (isDatabaseUser) {
      user.password = await hashPassword(newPassword.trim());
      await user.save();
    } else {
      user.password = await hashPassword(newPassword.trim());
    }

    return res.json({
      success: true,
      message: 'Password reset successfully.'
    });
  } catch (error) {
    console.error('Password reset error:', error);
    return res.status(500).json({
      error: 'Unable to reset password. Please try again.'
    });
  }
};


export const postAuthLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== 'string'
      || !email.trim()
      || typeof password !== 'string'
      || !password.trim()
      || password.trim().length > 1024
    ) {
      return res.status(400).json({
        error: 'Email and password are required.'
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    let matchedUser = null;
    let databaseAccountFound = false;

    if (isMongoConnected) {
      const dbUser = await UserModel.findOne({
        email: cleanEmail
      });

      if (dbUser) {
        databaseAccountFound = true;
        const verification = await verifyPassword(cleanPassword, dbUser.password);
        if (verification.matches && verification.needsUpgrade) {
          dbUser.password = await hashPassword(cleanPassword);
          await dbUser.save();
        }
        if (verification.matches) {
          matchedUser = {
            id: dbUser.id,
            name: dbUser.name,
            email: dbUser.email,
            password: dbUser.password,
            phone: dbUser.phone,
            ageBand: dbUser.ageBand,
            preferredLanguage: dbUser.preferredLanguage,
            theme: dbUser.theme,
            role: dbUser.role,
            streakDays: dbUser.streakDays,
            createdAt: dbUser.createdAt
          };
        }
      }
    }

    // Fallback to memoryUsers if not found or MongoDB offline
    if (!matchedUser && (!isMongoConnected || !databaseAccountFound)) {
      let memUser = null;
      for (const candidate of memoryUsers) {
        if (candidate.email.toLowerCase() !== cleanEmail) continue;
        const verification = await verifyPassword(cleanPassword, candidate.password);
        if (!verification.matches) continue;
        if (verification.needsUpgrade) {
          candidate.password = await hashPassword(cleanPassword);
        }
        memUser = candidate;
        break;
      }

      if (memUser) {
        matchedUser = memUser;
      }
    }

    if (!matchedUser) {
      return res.status(401).json({
        error: 'Invalid email or password. Please try again or use the demo login credentials.'
      });
    }

    const {
      password: _password,
      recoveryQuestions: _recoveryQuestions,
      ...safeUser
    } = matchedUser;
    safeUser.userToken = createUserToken(matchedUser);

    if (
      matchedUser.role === 'admin' ||
      matchedUser.role === 'super_admin'
    ) {
      const payload = Buffer.from(
        JSON.stringify({
          userId: matchedUser.id,
          role: matchedUser.role,
          expiresAt: Date.now() + (8 * 60 * 60 * 1000),
        })
      ).toString('base64url');

      const signature = crypto
        .createHmac('sha256', ADMIN_SESSION_SECRET)
        .update(payload)
        .digest('base64url');

      safeUser.adminToken = `${payload}.${signature}`;
    }

    return res.json({
      success: true,
      message: 'Login successful!',
      user: safeUser
    });

  } catch (error) {
    console.error('Login error:', error);

    res.status(500).json({
      error: 'Server error during sign in.'
    });
  }
};

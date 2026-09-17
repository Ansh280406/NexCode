const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const User = require('../models/User');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_PASSWORD_HASH =
  '$2b$12$wtxsHdmFDuQ0MINbmR.gh.d4s9OH0eiXPwb3MV2mo2sFp3kD./QSW';
const JWT_ALGORITHM = 'HS256';
const JWT_AUDIENCE = 'nexcode-web';
const JWT_ISSUER = 'nexcode-api';
const JWT_EXPIRES_IN = '7d';

class AuthServiceError extends Error {
  constructor(message, statusCode, code, details) {
    super(message);
    this.name = 'AuthServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error('JWT_SECRET is required');
  }

  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('JWT_SECRET must be at least 32 bytes');
  }

  return secret;
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function serializeUser(user) {
  return {
    _id: user._id,
    email: user.email,
    displayName: user.displayName
  };
}

function validateRegistrationInput(input = {}) {
  const payload = input && typeof input === 'object' && !Array.isArray(input)
    ? input
    : {};
  const email = normalizeEmail(payload.email);
  const password = typeof payload.password === 'string' ? payload.password : '';
  const displayName =
    typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
  const errors = {};

  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    errors.email = 'A valid email address is required';
  }

  const passwordLength = Buffer.byteLength(password, 'utf8');
  if (passwordLength < 8 || passwordLength > 72) {
    errors.password = 'Password must be between 8 and 72 UTF-8 bytes';
  }

  if (displayName.length < 2 || displayName.length > 80) {
    errors.displayName = 'Display name must be between 2 and 80 characters';
  }

  if (Object.keys(errors).length > 0) {
    throw new AuthServiceError(
      'Registration data is invalid',
      400,
      'VALIDATION_ERROR',
      errors
    );
  }

  return { email, password, displayName };
}

function validateLoginInput(input = {}) {
  const payload = input && typeof input === 'object' && !Array.isArray(input)
    ? input
    : {};
  const email = normalizeEmail(payload.email);
  const password = typeof payload.password === 'string' ? payload.password : '';
  const passwordLength = Buffer.byteLength(password, 'utf8');

  if (
    !EMAIL_PATTERN.test(email) ||
    email.length > 254 ||
    passwordLength === 0 ||
    passwordLength > 72
  ) {
    throw new AuthServiceError(
      'Email and password are required',
      400,
      'VALIDATION_ERROR'
    );
  }

  return { email, password };
}

function signAccessToken(userId) {
  return jwt.sign({}, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    audience: process.env.JWT_AUDIENCE || JWT_AUDIENCE,
    expiresIn: process.env.JWT_EXPIRES_IN || JWT_EXPIRES_IN,
    issuer: process.env.JWT_ISSUER || JWT_ISSUER,
    subject: userId.toString()
  });
}

function verifyAccessToken(token) {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
    audience: process.env.JWT_AUDIENCE || JWT_AUDIENCE,
    issuer: process.env.JWT_ISSUER || JWT_ISSUER
  });
}

function validateAuthConfiguration() {
  getJwtSecret();
}

async function register(input) {
  const { email, password, displayName } = validateRegistrationInput(input);

  try {
    const existingUser = await User.exists({ email });
    if (existingUser) {
      throw new AuthServiceError(
        'An account with this email already exists',
        409,
        'EMAIL_ALREADY_EXISTS'
      );
    }

    const user = new User({ email, password, displayName });
    await user.save();

    return {
      token: signAccessToken(user._id),
      user: serializeUser(user)
    };
  } catch (error) {
    if (error instanceof AuthServiceError) throw error;

    if (error?.code === 11000 && error?.keyPattern?.email) {
      throw new AuthServiceError(
        'An account with this email already exists',
        409,
        'EMAIL_ALREADY_EXISTS'
      );
    }

    if (error?.name === 'ValidationError') {
      throw new AuthServiceError(
        'Registration data is invalid',
        400,
        'VALIDATION_ERROR'
      );
    }

    throw error;
  }
}

async function login(input) {
  const { email, password } = validateLoginInput(input);

  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user) {
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    throw new AuthServiceError(
      'Invalid email or password',
      401,
      'INVALID_CREDENTIALS'
    );
  }

  const passwordMatches = await user.comparePassword(password);
  if (!passwordMatches) {
    throw new AuthServiceError(
      'Invalid email or password',
      401,
      'INVALID_CREDENTIALS'
    );
  }

  return {
    token: signAccessToken(user._id),
    user: serializeUser(user)
  };
}

module.exports = {
  AuthServiceError,
  login,
  register,
  validateAuthConfiguration,
  verifyAccessToken
};

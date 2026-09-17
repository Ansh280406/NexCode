const authService = require('../services/authService');

const DEFAULT_COOKIE_NAME = 'nexcode_token';
const DEFAULT_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getCookieName() {
  return process.env.AUTH_COOKIE_NAME || DEFAULT_COOKIE_NAME;
}

function getCookieOptions() {
  const configuredMaxAge = Number.parseInt(
    process.env.AUTH_COOKIE_MAX_AGE_MS,
    10
  );

  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge:
      Number.isInteger(configuredMaxAge) && configuredMaxAge > 0
        ? configuredMaxAge
        : DEFAULT_COOKIE_MAX_AGE_MS,
    path: '/'
  };
}

function sendServiceError(error, res, next) {
  if (!(error instanceof authService.AuthServiceError)) {
    return next(error);
  }

  const response = {
    error: {
      code: error.code,
      message: error.message
    }
  };

  if (error.details) {
    response.error.details = error.details;
  }

  return res.status(error.statusCode).json(response);
}

async function register(req, res, next) {
  try {
    const result = await authService.register(req.body);
    res.cookie(getCookieName(), result.token, getCookieOptions());

    return res.status(201).json({ user: result.user });
  } catch (error) {
    return sendServiceError(error, res, next);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);
    res.cookie(getCookieName(), result.token, getCookieOptions());

    return res.status(200).json({ user: result.user });
  } catch (error) {
    return sendServiceError(error, res, next);
  }
}

async function logout(_req, res, next) {
  try {
    const cookieOptions = getCookieOptions();
    delete cookieOptions.maxAge;

    res.clearCookie(getCookieName(), cookieOptions);
    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    return next(error);
  }
}

async function me(req, res, next) {
  try {
    return res.status(200).json({ user: req.user });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  login,
  logout,
  me,
  register
};

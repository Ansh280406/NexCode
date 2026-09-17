const mongoose = require('mongoose');

const User = require('../models/User');
const { verifyAccessToken } = require('../services/authService');

const DEFAULT_COOKIE_NAME = 'nexcode_token';

function unauthorized(res) {
  return res.status(401).json({
    error: {
      code: 'UNAUTHORIZED',
      message: 'Unauthorized'
    }
  });
}

async function authenticate(req, res, next) {
  const cookieName = process.env.AUTH_COOKIE_NAME || DEFAULT_COOKIE_NAME;
  const token = req.cookies?.[cookieName];

  if (!token) {
    return unauthorized(res);
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return unauthorized(res);
  }

  if (
    typeof payload !== 'object' ||
    typeof payload.sub !== 'string' ||
    !mongoose.isObjectIdOrHexString(payload.sub)
  ) {
    return unauthorized(res);
  }

  try {
    const user = await User.findById(payload.sub)
      .select('_id email displayName')
      .lean();

    if (!user) {
      return unauthorized(res);
    }

    req.user = {
      _id: user._id,
      email: user.email,
      displayName: user.displayName
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = authenticate;

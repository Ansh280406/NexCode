const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_BCRYPT_ROUNDS = 12;

function getBcryptRounds() {
  const rounds = Number.parseInt(process.env.BCRYPT_ROUNDS, 10);
  return Number.isInteger(rounds) && rounds >= 10 && rounds <= 15
    ? rounds
    : DEFAULT_BCRYPT_ROUNDS;
}

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true,
      maxlength: [254, 'Email cannot exceed 254 characters'],
      match: [EMAIL_PATTERN, 'Email must be valid']
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required'],
      select: false
    },
    displayName: {
      type: String,
      required: [true, 'Display name is required'],
      trim: true,
      minlength: [2, 'Display name must contain at least 2 characters'],
      maxlength: [80, 'Display name cannot exceed 80 characters']
    }
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
      transform: (_document, result) => {
        delete result.passwordHash;
        return result;
      }
    },
    toObject: {
      transform: (_document, result) => {
        delete result.passwordHash;
        return result;
      }
    }
  }
);

userSchema.index({ email: 1 }, { unique: true });

userSchema.virtual('password').set(function setPassword(password) {
  this.passwordHash = password;
});

userSchema.pre('validate', function validatePlaintextPassword() {
  if (!this.isModified('passwordHash')) {
    return;
  }

  const byteLength = Buffer.byteLength(this.passwordHash || '', 'utf8');
  if (byteLength < 8 || byteLength > 72) {
    this.invalidate(
      'passwordHash',
      'Password must be between 8 and 72 UTF-8 bytes'
    );
  }

});

userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('passwordHash')) return;

  this.passwordHash = await bcrypt.hash(this.passwordHash, getBcryptRounds());
});

userSchema.methods.comparePassword = function comparePassword(candidatePassword) {
  if (!this.passwordHash) {
    throw new Error(
      'passwordHash was not selected; query the user with +passwordHash before comparison'
    );
  }

  return bcrypt.compare(candidatePassword, this.passwordHash);
};

module.exports = mongoose.model('User', userSchema);

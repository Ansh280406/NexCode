const mongoose = require('mongoose');

const TEAM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

const teamSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Team name is required'],
      trim: true,
      minlength: [2, 'Team name must contain at least 2 characters'],
      maxlength: [100, 'Team name cannot exceed 100 characters']
    },
    teamCode: {
      type: String,
      required: [true, 'Team code is required'],
      uppercase: true,
      trim: true,
      match: [TEAM_CODE_PATTERN, 'Team code must contain exactly 6 valid characters']
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Team owner is required']
    },
    members: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User'
        }
      ],
      default: []
    },
    // Temporary compatibility for the Phase 1 Atlas roomCode_1 index.
    roomCode: {
      type: String,
      select: false
    }
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
      transform: (_document, result) => {
        delete result.roomCode;
        return result;
      }
    },
    toObject: {
      transform: (_document, result) => {
        delete result.roomCode;
        return result;
      }
    }
  }
);

teamSchema.index({ teamCode: 1 }, { unique: true });
teamSchema.index({ members: 1 });

teamSchema.pre('validate', function normalizeTeam() {
  if (this.teamCode) {
    this.teamCode = this.teamCode.toUpperCase();
    this.roomCode = this.teamCode;
  }

  if (!this.owner) return;

  const uniqueMemberIds = new Map();
  for (const memberId of this.members) {
    if (memberId) uniqueMemberIds.set(memberId.toString(), memberId);
  }
  uniqueMemberIds.set(this.owner.toString(), this.owner);
  this.members = [...uniqueMemberIds.values()];
});

module.exports = mongoose.model('Team', teamSchema);

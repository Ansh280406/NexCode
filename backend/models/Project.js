const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Project name is required'],
      trim: true,
      minlength: [1, 'Project name is required'],
      maxlength: [120, 'Project name cannot exceed 120 characters']
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Project owner is required']
    },
    scope: {
      type: String,
      required: [true, 'Project scope is required'],
      enum: {
        values: ['personal', 'team'],
        message: 'Project scope must be personal or team'
      }
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null
    },
    latestVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProjectVersion',
      default: null
    }
  },
  {
    timestamps: true,
    optimisticConcurrency: true
  }
);

projectSchema.index({ owner: 1, scope: 1, updatedAt: -1 });
projectSchema.index({ team: 1, updatedAt: -1 });

projectSchema.pre('validate', function validateScopeOwnership() {
  if (this.scope === 'personal' && this.team !== null && this.team !== undefined) {
    this.invalidate('team', 'Personal projects cannot belong to a team');
  }

  if (this.scope === 'team' && !this.team) {
    this.invalidate('team', 'Team projects must reference a team');
  }

});

module.exports = mongoose.model('Project', projectSchema);

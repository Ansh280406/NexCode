const mongoose = require('mongoose');

const snapshotSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Snapshot owner is required'],
      immutable: true
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
      immutable: true
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      immutable: true
    },
    version: {
      type: Number,
      min: 1,
      validate: Number.isInteger,
      immutable: true
    },
    s3Key: {
      type: String,
      required: [true, 'S3 object key is required'],
      trim: true,
      maxlength: [1024, 'S3 object key cannot exceed 1024 characters'],
      immutable: true
    },
    name: {
      type: String,
      required: [true, 'Snapshot name is required'],
      trim: true,
      minlength: [1, 'Snapshot name is required'],
      maxlength: [120, 'Snapshot name cannot exceed 120 characters']
    },
    timestamp: {
      type: Date,
      default: Date.now,
      immutable: true
    },
    archiveSize: {
      type: Number,
      required: true,
      min: 0,
      immutable: true
    },
    fileCount: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isInteger,
      immutable: true
    },
    checksum: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-f0-9]{64}$/,
      immutable: true
    }
  },
  {
    optimisticConcurrency: true
  }
);

snapshotSchema.index({ s3Key: 1 }, { unique: true });
snapshotSchema.index({ owner: 1, team: 1, timestamp: -1 });
snapshotSchema.index(
  { owner: 1, workspaceId: 1, version: 1 },
  {
    unique: true,
    name: 'unique_personal_workspace_version',
    partialFilterExpression: {
      workspaceId: { $type: 'objectId' },
      version: { $type: 'number' }
    }
  }
);
snapshotSchema.index({ team: 1, timestamp: -1 });
snapshotSchema.index({ team: 1, checksum: 1 });
snapshotSchema.index({ owner: 1, team: 1, checksum: 1 });

module.exports = mongoose.model('Snapshot', snapshotSchema);

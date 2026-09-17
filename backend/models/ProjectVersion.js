const mongoose = require('mongoose');

const projectVersionSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: [true, 'Project reference is required'],
      immutable: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Version creator is required'],
      immutable: true
    },
    sourceSessionId: {
      type: String,
      required: [true, 'Source session ID is required'],
      trim: true,
      maxlength: [200, 'Source session ID cannot exceed 200 characters'],
      immutable: true
    },
    s3Bucket: {
      type: String,
      required: [true, 'S3 bucket is required'],
      trim: true,
      maxlength: [255, 'S3 bucket cannot exceed 255 characters'],
      immutable: true
    },
    s3Key: {
      type: String,
      required: [true, 'S3 object key is required'],
      trim: true,
      maxlength: [1024, 'S3 object key cannot exceed 1024 characters'],
      immutable: true
    },
    archiveSize: {
      type: Number,
      required: [true, 'Archive size is required'],
      min: [0, 'Archive size cannot be negative'],
      immutable: true
    },
    fileCount: {
      type: Number,
      required: [true, 'File count is required'],
      min: [0, 'File count cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'File count must be an integer'
      },
      immutable: true
    },
    checksum: {
      type: String,
      required: [true, 'Checksum is required'],
      lowercase: true,
      trim: true,
      match: [/^[a-f0-9]{64}$/, 'Checksum must be a SHA-256 hex digest'],
      immutable: true
    },
    message: {
      type: String,
      trim: true,
      maxlength: [250, 'Version message cannot exceed 250 characters'],
      default: '',
      immutable: true
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    optimisticConcurrency: true
  }
);

projectVersionSchema.index({ project: 1, createdAt: -1 });
projectVersionSchema.index({ createdBy: 1, createdAt: -1 });
projectVersionSchema.index({ s3Key: 1 }, { unique: true });

module.exports = mongoose.model('ProjectVersion', projectVersionSchema);

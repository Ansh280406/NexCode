const mongoose = require('mongoose');

const DEFAULT_SERVER_SELECTION_TIMEOUT_MS = 10000;
const DEFAULT_MAX_POOL_SIZE = 10;

let connectionPromise = null;
let listenersRegistered = false;

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function registerConnectionListeners() {
  if (listenersRegistered) return;

  mongoose.connection.on('connected', () => {
    console.log('[Database] MongoDB connected');
  });

  mongoose.connection.on('disconnected', () => {
    connectionPromise = null;
    console.warn('[Database] MongoDB disconnected');
  });

  mongoose.connection.on('error', (error) => {
    console.error('[Database] MongoDB connection error:', error.message);
  });

  listenersRegistered = true;
}

async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required to connect to MongoDB');
  }

  registerConnectionListeners();
  mongoose.set('strictQuery', true);

  const options = {
    autoIndex: process.env.NODE_ENV !== 'production',
    maxPoolSize: readPositiveInteger(
      process.env.MONGODB_MAX_POOL_SIZE,
      DEFAULT_MAX_POOL_SIZE
    ),
    serverSelectionTimeoutMS: readPositiveInteger(
      process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      DEFAULT_SERVER_SELECTION_TIMEOUT_MS
    )
  };

  if (process.env.MONGODB_DB_NAME) {
    options.dbName = process.env.MONGODB_DB_NAME;
  }

  connectionPromise = mongoose
    .connect(uri, options)
    .then(() => mongoose.connection)
    .catch((error) => {
      connectionPromise = null;
      throw error;
    });

  return connectionPromise;
}

async function disconnectDatabase() {
  connectionPromise = null;

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDatabase,
  disconnectDatabase
};

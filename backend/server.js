require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const connectDB = require('./config/database');
const apiRoutes = require('./routes');
const errorHandler = require('./middleware/errorHandler');

// Explicitly preload core database models (Issue #25, #26)
require('./models');

const app = express();
const PORT = process.env.PORT || 5000;

// Fail fast in production if critical JWT configuration is missing
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('FATAL CONFIGURATION ERROR: JWT_SECRET environment variable must be set in production mode.');
  process.exit(1);
}

// Trust Render / reverse proxy X-Forwarded-For headers for rate limiters and audit logging
app.set('trust proxy', 1);

// Connect to MongoDB
connectDB();

// Production CORS Configuration
const configuredOrigins = [
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : [])
]
  .map((o) => (o || '').trim().replace(/\/+$/, ''))
  .filter(Boolean);

const devLocalOrigins = process.env.NODE_ENV === 'production'
  ? []
  : ['http://localhost:3000', 'http://127.0.0.1:3000'];

const allowedOrigins = Array.from(new Set([...configuredOrigins, ...devLocalOrigins]));

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests, same-origin, or development mode
    if (!origin || process.env.NODE_ENV !== 'production') {
      return callback(null, true);
    }
    const normalizedOrigin = origin.replace(/\/+$/, '');
    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }
    const corsError = new Error(`CORS policy violation: Origin '${origin}' is not permitted.`);
    corsError.statusCode = 403;
    return callback(corsError);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' })); // Supports standard JSON & up to 5 MB base64 resume uploads

// Health & Readiness Endpoints (Liveness/Readiness probes for cloud orchestrators)
app.get('/api/health', (req, res) => {
  const dbStatus = mongoose.connection.readyState;
  const statusMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };

  const isHealthy = dbStatus === 1;

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'healthy' : 'degraded',
    platform: 'WorkLedger Enterprise API',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: {
      status: statusMap[dbStatus] || 'unknown',
      connected: isHealthy
    },
    environment: process.env.NODE_ENV || 'development'
  });
});

app.get('/', (req, res) => {
  res.status(200).json({
    status: 'online',
    platform: 'WorkLedger API Service',
    message: 'Backend is running successfully.'
  });
});

// Mount central API routes
app.use('/api', apiRoutes);

// Centralized error handler (Issue #26)
app.use(errorHandler);

const server = app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});

// Graceful Shutdown for Container & Cloud Environments
const handleGracefulShutdown = (signal) => {
  console.log(`Received ${signal}. Initiating graceful shutdown...`);
  server.close(async () => {
    console.log('HTTP server closed. Terminating database connections...');
    try {
      await mongoose.connection.close(false);
      console.log('MongoDB connection closed cleanly.');
      process.exit(0);
    } catch (err) {
      console.error('Error closing MongoDB connection:', err);
      process.exit(1);
    }
  });

  // Force close process after 10-second timeout if hanging
  setTimeout(() => {
    console.error('Graceful shutdown timeout exceeded. Forcefully exiting.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

module.exports = app;

import http from 'http';
import mongoose from 'mongoose';
import app from './app.js';
import connectDB from './config/db.js';
import { connectRedis } from './config/cache.js';
import config from './config/index.js';
import { initFirebase } from './config/firebase.js';
import { initSocket, closeSocket } from './config/socket.js';
import { startAgenda, stopAgenda } from './config/agenda.js';
import { checkIntegrations } from './config/startupCheck.js';
import logger from './utils/logger.js';

const start = async () => {
  try {
    // Boot sequence — order matters
    checkIntegrations(); // logs credential health (no secrets) before anything else
    await connectDB();
    await connectRedis();
    initFirebase();
    await startAgenda(); // durable, restart-safe consultation reminders

    // Wrap Express in an HTTP server so Socket.io can share the same port.
    const httpServer = http.createServer(app);
    initSocket(httpServer);

    const server = httpServer.listen(config.port, () => {
      logger.info(`KnockMedic API + Socket.io started on port ${config.port} [${config.env}]`);
    });

    // ── Graceful Shutdown ─────────────────────────────────────────────────────
    const shutdown = async (signal) => {
      logger.info(`${signal} received — shutting down gracefully`);

      closeSocket();
      await stopAgenda();
      server.close(async () => {
        try {
          await mongoose.connection.close();
          logger.info('MongoDB connection closed');
        } catch (err) {
          logger.error('Error closing MongoDB:', err);
        }
        process.exit(0);
      });

      setTimeout(() => {
        logger.error('Graceful shutdown timed out — forcing exit');
        process.exit(1);
      }, 15_000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT',  () => shutdown('SIGINT'));

    process.on('unhandledRejection', (reason) => {
      // Log and keep serving. A single rejected promise (e.g. a failed
      // third-party upload) must never take the whole server down.
      logger.error('Unhandled Promise Rejection:', reason);
    });

    process.on('uncaughtException', (err) => {
      logger.error('Uncaught Exception:', err);
      shutdown('uncaughtException');
    });

  } catch (err) {
    logger.error('Failed to start server:', err);
    process.exit(1);
  }
};

start();

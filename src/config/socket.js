import { Server } from 'socket.io';
import config from './index.js';
import logger from '../utils/logger.js';
import { verifyAccessToken } from '../utils/jwt.js';
import AmbulanceRequest from '../modules/ambulance/ambulanceRequest.model.js';
import Consultation from '../modules/consultation/consultation.model.js';

let io = null;

export const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: { origin: config.allowedOrigins, credentials: true },
  });

  // Authenticate every socket using the same access token as the REST API.
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.query?.token;
      if (!token) return next(new Error('Auth token required'));
      const payload = verifyAccessToken(token);
      socket.userId = payload.userId;
      return next();
    } catch {
      return next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    // Personal room for user-targeted events (notifications, etc.).
    if (socket.userId) socket.join(`user:${socket.userId}`);

    // Follow a specific ambulance request — only if it belongs to this user.
    socket.on('ambulance:track', async ({ requestId } = {}) => {
      try {
        if (!requestId) return;
        const reqDoc = await AmbulanceRequest.findById(requestId).select('userId').lean();
        if (!reqDoc || String(reqDoc.userId) !== String(socket.userId)) {
          return socket.emit('ambulance:error', { message: 'Not authorized to track this request' });
        }
        socket.join(`request:${requestId}`);
        socket.emit('ambulance:tracking', { requestId });
      } catch {
        socket.emit('ambulance:error', { message: 'Tracking failed' });
      }
    });

    socket.on('ambulance:untrack', ({ requestId } = {}) => {
      if (requestId) socket.leave(`request:${requestId}`);
    });

    // Join a consultation chat room — only if this consultation belongs to the user.
    socket.on('consultation:join', async ({ consultationId } = {}) => {
      try {
        if (!consultationId) return;
        const c = await Consultation.findById(consultationId).select('userId').lean();
        if (!c || String(c.userId) !== String(socket.userId)) {
          return socket.emit('consultation:error', { message: 'Not authorized for this consultation' });
        }
        socket.join(`consultation:${consultationId}`);
        socket.emit('consultation:joined', { consultationId });
      } catch {
        socket.emit('consultation:error', { message: 'Could not join consultation' });
      }
    });

    socket.on('consultation:leave', ({ consultationId } = {}) => {
      if (consultationId) socket.leave(`consultation:${consultationId}`);
    });
  });

  logger.info('Socket.io initialized');
  return io;
};

export const getIO = () => io;

export const emitToRequest = (requestId, event, payload) => {
  if (io) io.to(`request:${requestId}`).emit(event, payload);
};

export const emitToUser = (userId, event, payload) => {
  if (io) io.to(`user:${userId}`).emit(event, payload);
};

export const emitToConsultation = (consultationId, event, payload) => {
  if (io) io.to(`consultation:${consultationId}`).emit(event, payload);
};

export const closeSocket = () => { if (io) io.close(); };

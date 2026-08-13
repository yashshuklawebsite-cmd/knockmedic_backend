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

  io.on('connection', async (socket) => {
    // Personal room for user-targeted events (notifications, etc.).
    if (socket.userId) {
      socket.join(`user:${socket.userId}`);

      // Auto-join hospital room based on user affiliation (Hospital Owner or Front-Desk Staff)
      try {
        const Hospital = (await import('../modules/hospital/hospital.model.js')).default;
        const h = await Hospital.findOne({
          $or: [
            { userId: socket.userId },
            { staff: { $elemMatch: { userId: socket.userId, status: 'active' } } },
          ],
        }).select('_id name').lean();

        if (h) {
          socket.hospitalId = h._id.toString();
          socket.join(`hospital:${h._id}`);
          socket.emit('hospital:joined', { hospitalId: h._id.toString(), hospitalName: h.name, autoJoined: true });
          logger.info(`⚡ Socket ${socket.id} (user: ${socket.userId}) joined room: hospital:${h._id} (${h.name})`);
        }
      } catch (err) {
        logger.warn('Socket auto-join hospital room error:', err.message);
      }
    }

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

    // Hospital Front Desk / Admin Room (explicit join fallback)
    socket.on('hospital:join', ({ hospitalId } = {}) => {
      if (hospitalId) {
        socket.join(`hospital:${hospitalId}`);
        socket.emit('hospital:joined', { hospitalId, connectedAt: new Date().toISOString() });
      }
    });

    socket.on('hospital:leave', ({ hospitalId } = {}) => {
      if (hospitalId) {
        socket.leave(`hospital:${hospitalId}`);
      }
    });

    // Admin Dashboard Room
    socket.on('admin:join', () => {
      socket.join('admin:dashboard');
      socket.emit('admin:joined', { room: 'admin:dashboard', connectedAt: new Date().toISOString() });
    });

    socket.on('admin:leave', () => {
      socket.leave('admin:dashboard');
    });
  });

  logger.info('Socket.io initialized');
  return io;
};

export const getIO = () => io;

export const emitToHospital = (hospitalId, event, payload) => {
  if (io && hospitalId) io.to(`hospital:${hospitalId}`).emit(event, payload);
};

export const emitToMultipleHospitals = (hospitalIds = [], event, payload) => {
  if (io && Array.isArray(hospitalIds)) {
    hospitalIds.forEach((hId) => {
      if (hId) io.to(`hospital:${hId}`).emit(event, payload);
    });
  }
};

export const emitToAdminDashboard = (event, payload) => {
  if (io) io.to('admin:dashboard').emit(event, payload);
};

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

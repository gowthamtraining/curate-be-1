import { createServer } from 'http';
import { Server } from 'socket.io';

let io: Server;

export const initializeSocket = (app: Express.Application) => {
  const httpServer = createServer(app);
  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:5173',
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

  io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    socket.on('join-project', (projectId) => {
      socket.join(projectId);
      console.log(`Socket ${socket.id} joined room ${projectId}`);
    });

    socket.on('leave-project', (projectId) => {
      socket.leave(projectId);
      console.log(`Socket ${socket.id} left room ${projectId}`);
    });

    socket.on('disconnect', () => {
      console.log('Client disconnected:', socket.id);
    });
  });

  return httpServer;
};

export const emitS3Url = (projectId: string, s3Url: string) => {
  if (!io) {
    console.error('Socket.IO not initialized');
    return;
  }

  console.log(`Emitting to room ${projectId}:`, s3Url);
  io.to(projectId).emit('s3-url-update', { projectId, s3Url });
};
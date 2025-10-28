"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitS3Url = exports.initializeSocket = void 0;
const http_1 = require("http");
const socket_io_1 = require("socket.io");
let io;
const initializeSocket = (app) => {
    const httpServer = (0, http_1.createServer)(app);
    io = new socket_io_1.Server(httpServer, {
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
exports.initializeSocket = initializeSocket;
const emitS3Url = (projectId, s3Url) => {
    if (!io) {
        console.error('Socket.IO not initialized');
        return;
    }
    console.log(`Emitting to room ${projectId}:`, s3Url);
    io.to(projectId).emit('s3-url-update', { projectId, s3Url });
};
exports.emitS3Url = emitS3Url;

"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.subscriptionController = exports.projectsController = exports.authController = void 0;
var auth_controller_1 = require("./auth.controller");
Object.defineProperty(exports, "authController", { enumerable: true, get: function () { return __importDefault(auth_controller_1).default; } });
var projects_controller_1 = require("./projects.controller");
Object.defineProperty(exports, "projectsController", { enumerable: true, get: function () { return __importDefault(projects_controller_1).default; } });
var subscription_controller_1 = require("./subscription.controller");
Object.defineProperty(exports, "subscriptionController", { enumerable: true, get: function () { return __importDefault(subscription_controller_1).default; } });

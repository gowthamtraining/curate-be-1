"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const deployment_controller_1 = require("../controllers/deployment.controller");
const godaddy_1 = require("../controllers/godaddy");
const s3_1 = require("../controllers/s3");
const DeployRoutes = express_1.default.Router();
DeployRoutes.get("/user/push/:projectId", deployment_controller_1.userGithubPush);
DeployRoutes.get("/admin/push/:projectId", deployment_controller_1.adminGithubPush);
DeployRoutes.post("/website/:projectId", deployment_controller_1.deployToS3);
DeployRoutes.post("/listGoDaddyDomains/", godaddy_1.listGoDaddyDomains);
DeployRoutes.post("/listAWSBucket/", s3_1.listS3Buckets);
DeployRoutes.post("/updateDomainCNAME/", s3_1.deploySite);
DeployRoutes.post("/onAkinoCurateDomain/:projectId", s3_1.deployOnAkinoCurateDomain);
exports.default = DeployRoutes;

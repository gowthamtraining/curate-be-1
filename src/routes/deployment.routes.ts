import express from "express";
import { verifyToken } from "../middlewares/authMiddleware";
import {
  adminGithubPush,
  deployToS3,
  userGithubPush,
} from "../controllers/deployment.controller";
import { listGoDaddyDomains } from "../controllers/godaddy";
import { deployOnAkinoCurateDomain, deploySite, listS3Buckets } from "../controllers/s3";
const DeployRoutes = express.Router();

DeployRoutes.get("/user/push/:projectId", userGithubPush);
DeployRoutes.get("/admin/push/:projectId", adminGithubPush);
DeployRoutes.post("/website/:projectId", deployToS3);
DeployRoutes.post("/listGoDaddyDomains/", listGoDaddyDomains);
DeployRoutes.post("/listAWSBucket/", listS3Buckets);
DeployRoutes.post("/updateDomainCNAME/", deploySite);
DeployRoutes.post("/onAkinoCurateDomain/:projectId", deployOnAkinoCurateDomain);

export default DeployRoutes;

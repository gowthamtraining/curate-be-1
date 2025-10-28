import { Router } from "express";
import {
  listPages, getPage, upsertPage,
  listCollections, getCollection, upsertCollection,
  getPresignedUpload, deployFromCms
} from "../controllers/cms.controller";

const r = Router();

// pages
r.get("/:projectId/pages", listPages);
r.get("/:projectId/pages/:slug", getPage);
r.put("/:projectId/pages/:slug", upsertPage);

// collections
r.get("/:projectId/collections", listCollections);
r.get("/:projectId/collections/:name", getCollection);
r.put("/:projectId/collections/:name", upsertCollection);

// assets (S3)
r.get("/upload-url", getPresignedUpload);

// deploy
r.post("/:projectId/deploy", deployFromCms);

export default r;

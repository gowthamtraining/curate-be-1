// routes/projects.routes.ts
import express from "express";
import multer from "multer";
import { projectsController } from "../controllers";
import {
  getChatHistory,
  handleGenerate,
} from "../controllers/generateController";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

router.post("/getProjectContentData", projectsController.getProjectContentData);
router.post("/generate-website", handleGenerate);
router.get("/get-chat/:projectId", getChatHistory);
router.get("/deleteProject/:id", projectsController.deleteProjectController);
router.post("/createProject", projectsController.createProjectController);
router.post("/updateContent", projectsController.updateContentController);
router.post("/saveEditorData", projectsController.saveEditorDataController);
router.get(
  "/getChatHistory/:projectId",
  projectsController.getChatHistoryController
);
router.get(
  "/getProjectData/:projectId",
  projectsController.getProjectDataController
);
router.get(
  "/getAllProjects/:userId",
  projectsController.getAllProjectsController
);
router.post(
  "/getGitBranches/:projectId",
  projectsController.getGitBranches
);
router.post(
  "/cancel-generation/:projectId",
  projectsController.cancelGenerationController
);

router.get("/projects/:projectId/cms/pages", projectsController.getCmsPages);
router.get("/projects/:projectId/cms", projectsController.getCmsBlob);
router.get("/projects/:projectId/cms/pages/:slug", projectsController.getCmsPage);
router.put("/projects/:projectId/cms/pages/:slug", projectsController.saveCmsPage);

/** NEW: collections */
router.get("/projects/:projectId/cms/collections", projectsController.getCmsCollections);
router.get("/projects/:projectId/cms/collections/:name", projectsController.getCmsCollection);
router.put("/projects/:projectId/cms/collections/:name", projectsController.saveCmsCollection);

/** upload */
router.post(
  "/projects/:projectId/cms/upload",
  upload.single("file"),
  projectsController.uploadCmsAsset
);

/** deploy */
router.post("/projects/:projectId/deploy", projectsController.deployProjectController);


export default router;

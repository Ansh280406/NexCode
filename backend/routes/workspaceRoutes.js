const express = require('express');

const workspaceController = require('../controllers/workspaceController');
const authenticate = require('../middleware/authenticate');

const router = express.Router();

router.use(authenticate);
router.get('/dashboard', workspaceController.getMainDashboard);
router.post('/sessions', workspaceController.createWorkspaceSession);
router.post('/snapshots/personal', workspaceController.savePersonalSnapshot);
router.get(
  '/workspaces/:workspaceId/versions',
  workspaceController.getWorkspaceVersions
);
router.patch(
  '/workspaces/:workspaceId',
  workspaceController.renamePersonalWorkspace
);
router.post(
  '/workspaces/:workspaceId/versions/:snapshotId/restore',
  workspaceController.restoreWorkspaceVersion
);
router.delete(
  '/snapshots/:snapshotId',
  workspaceController.deletePersonalSnapshot
);
router.post(
  '/teams/:teamId/snapshots',
  workspaceController.saveTeamSnapshot
);
router.get(
  '/snapshots/:snapshotId/tree',
  workspaceController.getSnapshotTree
);
router.get(
  '/snapshots/:snapshotId/file',
  workspaceController.getSnapshotFile
);
router.get(
  '/snapshots/:snapshotId/download',
  workspaceController.downloadSnapshot
);
router.post(
  '/snapshots/:snapshotId/open',
  workspaceController.openSnapshot
);

module.exports = router;

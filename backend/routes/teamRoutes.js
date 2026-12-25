const express = require('express');

const teamController = require('../controllers/teamController');
const authenticate = require('../middleware/authenticate');

const router = express.Router();

router.use(authenticate);
router.get('/', teamController.getMyTeams);
router.post('/', teamController.createTeam);
router.post('/join', teamController.joinTeam);
router.delete('/:teamId/members/me', teamController.leaveTeam);
router.get('/:teamId', teamController.getTeamDashboard);

module.exports = router;

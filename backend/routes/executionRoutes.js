const express = require('express');

const executionController = require('../controllers/executionController');
const authenticate = require('../middleware/authenticate');

const router = express.Router();

router.post('/', authenticate, executionController.execute);

module.exports = router;

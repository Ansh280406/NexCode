const {
  ExecutionServiceError,
  executeCode
} = require('../services/executionService');

async function execute(req, res, next) {
  const { language, code, input } = req.body || {};

  try {
    const result = await executeCode(language, code, input);
    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof ExecutionServiceError) {
      return res.status(error.statusCode).json({
        code: error.code,
        output: '',
        error: error.message,
        exitCode: null,
        executionTime: error.executionTime
      });
    }
    return next(error);
  }
}

module.exports = { execute };

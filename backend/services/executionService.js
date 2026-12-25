const dockerService = require('./dockerService');
const fargateExecutionService = require('./fargateExecutionService');

function getExecutionProvider() {
  return (process.env.EXECUTION_PROVIDER || 'docker').trim().toLowerCase();
}

async function executeCode(language, code, input = '') {
  const provider = getExecutionProvider();
  if (provider === 'docker') {
    return dockerService.executeCode(language, code, input);
  }
  if (provider === 'fargate') {
    return fargateExecutionService.executeCode(language, code, input);
  }

  throw new dockerService.ExecutionServiceError(
    'The execution provider is not configured correctly',
    503,
    'EXECUTION_PROVIDER_INVALID'
  );
}

module.exports = {
  ExecutionServiceError: dockerService.ExecutionServiceError,
  executeCode,
  getExecutionProvider
};

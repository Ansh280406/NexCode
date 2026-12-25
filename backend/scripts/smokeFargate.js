const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { executeCode } = require('../services/fargateExecutionService');

async function main() {
  const result = await executeCode(
    'python',
    'print("FARGATE_V3_OK")',
    ''
  );
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

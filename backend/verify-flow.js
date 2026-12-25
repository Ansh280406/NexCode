const BASE_URL = process.env.VERIFY_BASE_URL || 'http://localhost:5000';
const SKIP_DOCKER = process.argv.includes('--skip-docker');
const REQUEST_TIMEOUT_MS = 30000;

let authCookie = '';

function describeError(error) {
  if (error.cause?.code) return `${error.message} (${error.cause.code})`;
  return error.message || String(error);
}

async function request(path, options = {}) {
  const headers = {
    accept: 'application/json',
    ...(options.body ? { 'content-type': 'application/json' } : {}),
    ...(authCookie ? { cookie: authCookie } : {}),
    ...options.headers
  };
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const responseText = await response.text();
  let body = null;

  if (responseText) {
    try {
      body = JSON.parse(responseText);
    } catch {
      body = responseText;
    }
  }

  if (!response.ok) {
    const apiMessage = body?.error?.message || body?.error || body?.message;
    throw new Error(
      `${options.method || 'GET'} ${path} returned ${response.status}` +
        (apiMessage ? `: ${apiMessage}` : '')
    );
  }

  return { body, response };
}

function getCookie(response) {
  const setCookie = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()[0]
    : response.headers.get('set-cookie');

  if (!setCookie) {
    throw new Error('Login succeeded but did not return an authentication cookie');
  }

  return setCookie.split(';', 1)[0];
}

async function runStep(number, name, action) {
  try {
    const detail = await action();
    console.log(`✅ SUCCESS Step ${number}: ${name}${detail ? ` - ${detail}` : ''}`);
    return detail;
  } catch (error) {
    console.error(`❌ FAILED Step ${number}: ${name} - ${describeError(error)}`);
    throw error;
  }
}

async function main() {
  const suffix = `${Date.now()}-${process.pid}`;
  const user = {
    displayName: 'NexCode Flow Test',
    email: `test-${suffix}@test.com`,
    password: `FlowTest-${suffix}!`
  };

  await runStep(1, 'Register, login, and authenticate', async () => {
    await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(user)
    });
    const login = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: user.email, password: user.password })
    });
    authCookie = getCookie(login.response);

    const profile = await request('/api/auth/me');
    if (profile.body?.user?.email !== user.email) {
      throw new Error('Authenticated profile did not match the registered user');
    }

    return user.email;
  });

  await runStep(2, 'Save and read a personal S3 snapshot', async () => {
    const session = await request('/api/workspace/sessions', {
      method: 'POST',
      body: { name: 'Verification Workspace' }
    });
    const sessionId = session.body?.sessionId;
    if (!sessionId) throw new Error('Workspace session ID was not returned');

    const files = [
      {
        path: 'main.py',
        content: 'name = input().strip()\nprint(f"Hello, {name}!")\n'
      },
      {
        path: 'README.md',
        content: '# NexCode verification snapshot\n'
      }
    ];

    for (const file of files) {
      await request(`/api/session/${encodeURIComponent(sessionId)}/file`, {
        method: 'POST',
        body: JSON.stringify(file)
      });
    }

    const saved = await request('/api/workspace/snapshots/personal', {
      method: 'POST',
      body: JSON.stringify({
        name: `Verification ${suffix}`,
        sessionId
      })
    });
    const snapshotId = saved.body?.snapshot?._id;
    if (!snapshotId) throw new Error('Saved snapshot ID was not returned');

    const tree = await request(`/api/workspace/snapshots/${snapshotId}/tree`);
    if (!Array.isArray(tree.body?.tree) || tree.body.tree.length === 0) {
      throw new Error('The uploaded snapshot returned an empty file tree');
    }

    const file = await request(
      `/api/workspace/snapshots/${snapshotId}/file?path=${encodeURIComponent('main.py')}`
    );
    if (file.body?.content !== files[0].content) {
      throw new Error('S3 file content did not match the uploaded source');
    }

    return `snapshot ${snapshotId}`;
  });

  if (SKIP_DOCKER) {
    console.log('⏭ SKIPPED Step 3: Code execution (--skip-docker was supplied)');
  } else {
    await runStep(3, 'Execute Python code', async () => {
      const execution = await request('/api/execute', {
        method: 'POST',
        body: JSON.stringify({
          language: 'python',
          code: 'print("Hello from Docker!")',
          input: ''
        })
      });

      if (execution.body?.error) {
        throw new Error(execution.body.error);
      }
      if (execution.body?.exitCode !== 0) {
        throw new Error(`Expected exit code 0, received ${execution.body?.exitCode}`);
      }
      if (execution.body?.output?.trim() !== 'Hello from Docker!') {
        throw new Error(`Unexpected output: ${execution.body?.output || '<empty>'}`);
      }

      return `${execution.body.executionTime} ms`;
    });
  }

  console.log('\nCore flow verification completed.');
}

main().catch(() => {
  process.exitCode = 1;
});

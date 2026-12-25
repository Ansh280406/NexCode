# NexCode

NexCode is an authenticated, browser-based cloud IDE. Users can create isolated workspaces, edit multi-file projects with Monaco Editor, execute code in local Docker containers or on-demand AWS ECS Fargate tasks, and save versioned workspace snapshots to personal or team storage backed by AWS S3 and MongoDB.

## Key features

- **Multi-file browser IDE**: Monaco Editor with file tree management (create, edit, rename, delete, and batch folder upload).
- **Isolated code execution**: Run C, C++ (C++20), Java, and Python inside hardened local Docker containers or one-job AWS ECS Fargate tasks.
- **Interactive terminal**: Authenticated Socket.IO terminal bridge backed by local Docker containers.
- **Personal & team workspaces**: Create/join/leave teams, manage personal workspaces, and save versioned ZIP snapshots to AWS S3 with checksum deduplication, restore, and download support.
- **Fail-closed security**: Authenticated JWT HTTP-only cookies, user-scoped session isolation, path traversal/symlink protection, and zero host-level code execution fallbacks.

## Repository structure

```text
NexCode/
├── frontend/          # React 19 + Vite + React Router + Monaco Editor + Axios
├── backend/           # Node.js + Express 5 + Socket.IO + Mongoose + AWS SDK (S3, ECS)
│   └── scripts/       # Operational scripts (e.g., Fargate smoke test)
├── runner/            # One-job AWS ECS Fargate execution runner & Dockerfile
├── infra/ecs/         # ECS Fargate task definition and smoke-test configs
└── Dockerfile         # Local Docker sandbox image (Ubuntu 22.04 + compilers/runtimes)
```

## Architecture

The frontend runs on `http://localhost:5173` and the backend API + Socket.IO server runs on `http://localhost:5000` by default.

```text
React Frontend (:5173)
        |
        | HTTP(S)/JSON + authenticated Socket.IO
        v
Express Backend (:5000)
   |          |                 |
   |          |                 +-- Local Docker sandbox or AWS ECS Fargate runner
   |          +-- AWS S3 snapshot archives & ephemeral execution job payloads
   +-- MongoDB users, teams, and snapshot metadata
```

## Security model

- Authentication uses a signed JWT stored in an HTTP-only cookie (`nexcode_token` by default).
- Workspace REST routes and Socket.IO connections require a valid authenticated user, and session IDs are scoped to their owning user.
- Workspace paths are resolved and validated against their real session directory; directory traversal and symlink escapes are rejected.
- User code runs only inside a local Docker container or a one-job AWS Fargate task. There is no PowerShell, Bash, compiler, interpreter, or PTY fallback on the backend host.
- Local execution containers run with networking disabled, all Linux capabilities dropped, `no-new-privileges`, a 128-process limit, 1 vCPU, 256 MB RAM, bounded output, and a 10-second timeout.
- The Fargate runner executes as a non-root user (`uid 10001`), drops all Linux capabilities, receives no reusable AWS task credentials, and accesses only short-lived presigned S3 URLs for its single job and result object.
- Each cloud execution runs on demand and terminates after returning its result; no idle runner service is kept running.
- If Docker is unavailable, local execution requests fail closed and interactive terminal sockets disconnect.

## Supported languages

| Language | Toolchain |
| :--- | :--- |
| C | `gcc` |
| C++ | `g++` (C++20) |
| Java | `javac` / OpenJDK |
| Python | `python3` |

## Prerequisites

- **Node.js** 20.19+ and **npm** 9+
- **Docker Desktop** or **Docker Engine** (required for local code execution and interactive terminals)
- **MongoDB** database (local or MongoDB Atlas)
- **AWS account** and **S3 bucket**

For AWS Fargate execution (`EXECUTION_PROVIDER=fargate`), you also need an Amazon ECR runner image (`nexcode-runner`), an ECS cluster and task definition, CloudWatch Logs, and an ECS task execution role. Fargate code execution does not require Docker on the backend host, though interactive terminals remain Docker-only.

## Configuration

### Backend (`backend/.env`)

Copy the example file and fill in your values:

```bash
cp backend/.env.example backend/.env
```

```dotenv
# Server
PORT=5000
CLIENT_ORIGIN="http://localhost:5173,http://127.0.0.1:5173"

# AWS S3 Configuration
AWS_REGION="your-aws-region"
# For local development, prefer an AWS CLI profile created with `aws login`.
AWS_EXECUTION_PROFILE="default"
# Static keys are optional and should never be committed. In AWS, use IAM roles.
# AWS_ACCESS_KEY_ID="your-access-key-id"
# AWS_SECRET_ACCESS_KEY="your-secret-access-key"
AWS_S3_BUCKET_NAME="your-s3-bucket-name"

# Execution provider: "docker" for local Docker or "fargate" for AWS ECS
EXECUTION_PROVIDER="docker"
ECS_CLUSTER="nexcode-execution-cluster"
ECS_TASK_DEFINITION="nexcode-runner:3"
ECS_RUNNER_CONTAINER="nexcode-runner"
ECS_SUBNET_IDS="subnet-xxxxxxxx,subnet-yyyyyyyy,subnet-zzzzzzzz"
ECS_SECURITY_GROUP_IDS="sg-xxxxxxxx"
ECS_ASSIGN_PUBLIC_IP="ENABLED"
EXECUTION_JOB_PREFIX="execution-jobs"
FARGATE_RESULT_TIMEOUT_MS=120000
FARGATE_POLL_INTERVAL_MS=1000

# MongoDB
MONGODB_URI="your-mongodb-connection-string"

# JWT Secret (at least 32 bytes)
JWT_SECRET="replace-with-a-random-secret-at-least-32-bytes-long"
```

- Set `EXECUTION_PROVIDER=fargate` to route code execution to AWS ECS Fargate.
- For local development with AWS, `AWS_EXECUTION_PROFILE=default` uses the temporary session created via `aws login`; avoid storing static IAM credentials in `.env`. In AWS deployments, omit the profile and rely on the workload's IAM role.
- Never commit `.env` files or credentials.

### Frontend (`frontend/.env`, optional)

The frontend defaults to `http://localhost:5000/api`. To override it, copy `frontend/.env.example` to `frontend/.env`:

```dotenv
VITE_API_URL=http://localhost:5000/api
```

## Installation

Install frontend and backend dependencies independently:

```bash
cd frontend
npm install

cd ../backend
npm install
```

## Building the container images

### Local Docker sandbox image

From the repository root:

```bash
docker build -t nexcode-env .
```

The backend also checks for `nexcode-env` on startup and attempts to build it automatically if missing.

### AWS ECS Fargate runner image

```bash
docker build -t nexcode-runner:v3 -f runner/Dockerfile runner
```

## Running locally

Start the backend:

```bash
cd backend
npm start
```

Start the frontend in a second terminal:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`.

## Production build & linting

```bash
cd frontend
npm run lint
npm run build
```

Production assets are emitted to `frontend/dist/`.

## Core API endpoints

| Prefix | Purpose |
| :--- | :--- |
| `/api/auth` | Registration, login, logout, and current authenticated user (`/me`). |
| `/api/teams` | List, create, join, leave, and view team dashboards. |
| `/api/workspace` | Main dashboard, session creation, and saving, listing, renaming, restoring, viewing, or downloading S3 snapshots. |
| `/api/session/:sessionId` | Authenticated file tree, read, save/create, folder creation, batch upload, rename/move, and delete operations for an owned session. |
| `/api/execute` | Authenticated code execution routed to Docker or ECS Fargate based on `EXECUTION_PROVIDER`. |
| `/api/status` | Service health, active execution provider, and Docker sandbox status. |

## Verification

### Backend syntax check

```bash
cd backend
npm test
```

### End-to-end flow check (Docker)

Run against a non-production MongoDB database and S3 bucket (creates a temporary user and snapshot and executes code in Docker):

```bash
cd backend
node verify-flow.js
```

### Fargate smoke test

With `EXECUTION_PROVIDER=fargate` and AWS credentials/profile configured:

```bash
cd backend
node scripts/smokeFargate.js
```
